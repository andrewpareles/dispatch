import { BrowserWindow, ipcMain, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Experimental_Steering as Steering, ModelMessage, UIMessage, UIMessageChunk } from "ai";
import { callText, itemIds, stopsItem, userCall, weave } from "../shared/spec";
import { logOf, open, savedLog, specOf } from "../shared/specState";
import type { AiSettings, ChatMode, ConnectMethod, Effort, Message, ModelOption, Thread } from "../shared/types";
import { requestLabel } from "../shared/waiting";
import { createTools, systemPrompt, type NativeTools, type PromptContext, type ToolContext } from "./agent";
import { ceiling, checkpointMessage, checkpointText, estimate, estimateMessages, hasHistory, isCheckpoint, isOverflow, KEEP, recentText, SHRINK, summarize, summaryRoom, UNKNOWN_WINDOW, type Compaction } from "./compaction";
import { WAIT_TOOL } from "./agent/user";
import { EnvVars } from "./envVars";
import { instructionsIn, instructionsPrompt } from "./instructions";
import { isTaskBranch, taskBranches } from "./branches";
import { notifyWaiting } from "./notify";
import { serialized } from "./layout";
import { allowWaiting, answerRequest, ask, requestApproval } from "./requests";
import { worktreeChanged } from "./status";
import { readTests } from "./tests";
import { isRepository } from "./git";
import { Providers, type ProviderModel } from "./providers";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { shellEnv } from "./shellEnv";
import { readJson, writeJson, type Store } from "./store";

// `--mock-ai` is for automated checks: keys skip the system keychain (whose first use can
// prompt), and replies come from the AI SDK's mock model instead of a provider.
const mockAi = process.argv.includes("--mock-ai");

/** How many model calls a reply may make: each tool round trip is one. */
const MAX_STEPS = 50;

/** Replies being started or streamed, by thread ID. */
const replies = new Map<string, AbortController>();
/** Those that are streaming. */
const streaming = new Set<string>();
/** Chats whose last reply couldn't start, or ended in an error (or with nothing to save). */
const failed = new Set<string>();
/** Chats whose last reply ended in an error partway, saved as far as it got: the last message it saved, which a retry goes on from. */
const cut = new Map<string, string>();

/** Where chats are kept, and how the windows are told they changed: set once the IPC is. */
let chatStore: Store | null = null;
let chatsChanged: () => void = () => {};
/** Chats the windows were asked to reply in, whose reply hasn't begun yet. */
const starting = new Set<string>();
/** How to reach each reply going between its steps, by thread ID. */
const steerings = new Map<string, Steering>();
/** The item of its spec each reply is working on, as it said with item_status, by thread ID. */
const workingOn = new Map<string, number>();
/** The items each reply said it finished, which the chat as saved doesn't have yet, by thread ID. */
const doneIn = new Map<string, Set<number>>();
/** Each reply going as far as it's got, as the windows have it, by thread ID: what it's done to its spec's items, which it can list. */
const live = new Map<string, { message: UIMessage | null }>();
/** Chats whose reply was stopped for an item the user revoked. */
const stopped = new Set<string>();
/** Chats whose reply the user stopped: what's left waits for them to say more, rather than getting a reply of its own. */
const halted = new Set<string>();
/** Models whose provider refused the images in a request, by ID, for as long as the app runs: sent a line in each one's place. */
const textOnly = new Set<string>();

/** What a model that takes no images is sent in an image's place. */
export const NO_IMAGE = "[An image, not sent: this model doesn't take images.]";

/** A part that's an image: a file of an image type, or (an older provider's tool result) an image's data, address or ID. */
const isImage = (part: unknown) => {
  const { type, mediaType } = (part ?? {}) as { type?: unknown; mediaType?: unknown };
  return (typeof mediaType === "string" && mediaType.startsWith("image")) || type === "image-data" || type === "image-url" || type === "image-file-id";
};

/** A request's messages with each image in them, the user's or a tool's result, a line saying it wasn't sent. */
function withoutImages<T extends { role: string; content: unknown }>(prompt: T[]): T[] {
  const note = { type: "text", text: NO_IMAGE };
  return prompt.map((message) => {
    if (!Array.isArray(message.content)) return message;
    const content = message.content.map((part: { type?: string; output?: { type?: string; value?: unknown } }) => {
      if (isImage(part)) return note;
      const output = part.type === "tool-result" ? part.output : undefined;
      if (output?.type !== "content" || !Array.isArray(output.value)) return part;
      return { ...part, output: { ...output, value: output.value.map((item) => (isImage(item) ? note : item)) } };
    });
    return { ...message, content };
  });
}

/** A provider refusing a request for its images (Bedrock's "doesn't support the image field", OpenAI's "image_url is only supported by certain models", and the like). */
function refusesImages(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${String((error as { responseBody?: unknown }).responseBody ?? "")}` : String(error);
  return /\bimage/i.test(text) && /(?:doesn't|does not|not) support|unsupported|only supported|not allowed|remove (?:the )?image/i.test(text);
}

/** Stops the chat's reply then and there, as the user's Stop does, if one's going or about to: none starts for what it hadn't taken in. */
export function interrupt(threadId: string): void {
  starting.delete(threadId);
  const reply = replies.get(threadId);
  if (!reply) return;
  halted.add(threadId);
  reply.abort();
}

/** Asks the windows to reply in the chat, as they're asked to in a task's branch's chat, unless a reply's going or asked for. */
export function replyTo(threadId: string): void {
  if (replies.has(threadId) || starting.has(threadId)) return;
  starting.add(threadId);
  askToReply(threadId);
}

/** Asks the windows to reply in the chat, and again a few times while its reply hasn't begun (a window busy closing the last one, say). */
function askToReply(threadId: string, tries = 4): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("chat:reply", threadId);
  setTimeout(() => {
    if (starting.has(threadId) && tries > 1) askToReply(threadId, tries - 1);
  }, 3000);
}

/**
 * A message the user added to a spec chat goes to the agent: between the steps of the reply
 * going, if there is one, else in a reply of its own. Revoking an item takes it out of the agent's
 * hands: with no reply going, nothing need be told; the item the reply is on stops it then and
 * there (see `settle` for what's next).
 */
export function specSent(threadId: string, message: Message): void {
  const call = userCall(message.text);
  // Replied about or added to, an item the reply said it finished is open again (see specOf).
  if ((call.name === "response" || call.name === "add") && call.id !== null) doneIn.get(threadId)?.delete(call.id);
  const reply = replies.get(threadId);
  if (!reply) {
    if (!stopsItem(call)) replyTo(threadId);
    return;
  }
  void (async () => {
    if (stopsItem(call) && call.id === (await workingItem(threadId, message.id))) {
      stopped.add(threadId);
      return reply.abort();
    }
    const steering = steerings.get(threadId);
    if (!steering) return;
    const { convertToModelMessages } = await import("ai");
    const [user] = await convertToModelMessages([{ role: "user", parts: (message.parts ?? [{ type: "text", text: message.text }]).map(fileAsText) }]);
    if (user?.role === "user") await steering.steer(user, { id: message.id });
  })();
}

/**
 * The item a spec chat's reply is on: the one it said with item_status, or else (it works on them in
 * order) the first it has left, from the chat as it was before the message `sent`.
 */
async function workingItem(threadId: string, sent: string): Promise<number | null> {
  const said = workingOn.get(threadId);
  if (said !== undefined) return said;
  const messages = ((await chatStore?.thread(threadId))?.messages ?? []).filter((m) => m.id !== sent);
  const done = doneIn.get(threadId);
  return specOf(savedLog(messages), true).find((item) => item.id !== null && open(item) && !done?.has(item.id))?.id ?? null;
}

/**
 * A reply in a spec chat ended: what it didn't take in (sent as it ended, or once it was stopped)
 * gets a reply of its own if it's for the agent: a new item, a reply about one, [keep going] (not
 * one revoked). And if it was stopped for an item revoked, the spec's other items get one, if any
 * are left to do.
 */
async function settle(threadId: string): Promise<void> {
  const wasStopped = stopped.delete(threadId);
  if (halted.delete(threadId) || failed.has(threadId)) return;
  const messages = (await chatStore?.thread(threadId))?.messages ?? [];
  const after = messages.slice(messages.map((m) => m.role).lastIndexOf("assistant") + 1);
  const forAgent = after.some((m) => {
    const call = m.role === "user" ? userCall(m.text) : null;
    // A spec's call, but one taking an item out of its hands (a plain message's reply the page asks for).
    return !!call && call.name !== "message" && !stopsItem(call);
  });
  if (forAgent || (wasStopped && specOf(savedLog(messages), false).some(open))) replyTo(threadId);
}

/**
 * The newest question from before every message was numbered ("[question] …") waiting for an answer: not answered yet (by a
 * saved answer_question call, or this reply's: `answered`), or replied to since ([response …] about it). Its message's ID.
 */
async function oldQuestion(threadId: string, answered: Set<string>): Promise<string> {
  const thread = await chatStore?.thread(threadId);
  if (!thread) throw new Error("Chat not found.");
  const saved = thread.messages.flatMap((m) =>
    (m.parts ?? []).flatMap((part) => {
      const asked = part.type === "tool-answer_question" ? (part as { output?: { question?: unknown } }).output?.question : undefined;
      return typeof asked === "string" ? [asked] : [];
    }),
  );
  const replied = new Set(specOf(savedLog(thread.messages), true, thread.notesDone).flatMap((i) => (i.question && i.state === "queued" ? [i.key] : [])));
  const question = [...thread.messages]
    .reverse()
    .find((m) => m.role === "user" && userCall(m.text).name === "question" && (!saved.includes(m.id) || replied.has(m.id)) && !answered.has(m.id));
  if (!question) throw new Error("There's no question with no number to answer: give the item's number.");
  answered.add(question.id);
  return question.id;
}

/** Chats with a reply in progress. */
export function replyingThreads(): string[] {
  return [...streaming];
}

/** The mode new chats start in, the app's: what a chat with none of its own goes by. Read once the IPC is. */
let appMode: () => Promise<ChatMode> = async () => "legacy";
export const defaultChatMode = () => appMode();

/** Whether the chat's last reply failed (couldn't start, or ended in an error, saved as far as it got), and nothing's replying to it. */
export function replyFailed(threadId: string): boolean {
  return failed.has(threadId);
}

/** A model ID a chat can keep. Whether it's offered is up to its provider, so a reply checks, and falls back to the default. */
export function isModel(id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length < 300;
}

interface SavedSettings {
  model?: string;
  autoApprove?: boolean;
  /** The effort picked for each model, by its ID. */
  efforts?: Record<string, Effort>;
  mode?: ChatMode;
}

/**
 * Settings → API keys and Chat, and assistant replies streamed to the page. `onChange` runs
 * when a reply starts or ends, and when a tool call starts or stops waiting for the user.
 */
export async function registerAiIpc(store: Store, onChange: () => void): Promise<void> {
  chatStore = store;
  chatsChanged = onChange;
  const encryptor = mockAi ? fakeEncryptor : safeStorageEncryptor;
  const secrets = new Secrets(path.join(store.dir, "api-keys.json"), encryptor);
  // For checks, the environment providers are found in is only what they give (never the
  // developer's own keys), and the catalog is a fixture's.
  const providers = new Providers(store.dir, secrets, {
    mock: mockAi,
    env: async () => (mockAi ? (JSON.parse(process.env.EFFICIENT_WORKTREES_PROVIDER_ENV || "{}") as Record<string, string>) : shellEnv()),
    catalogFixture: process.env.EFFICIENT_WORKTREES_MODELS_PATH,
  });
  const envVars = new EnvVars(path.join(store.dir, "env-vars.json"), encryptor);
  const settingsFile = path.join(store.dir, "chat-settings.json");

  const saved = async (): Promise<SavedSettings> => (await readJson<SavedSettings>(settingsFile)) ?? {};
  /** Saves a change, or one made from the settings as they are when it's saved. */
  const save = (change: SavedSettings | ((current: SavedSettings) => SavedSettings)) =>
    serialized(async () => {
      const current = await saved();
      await writeJson(settingsFile, { ...current, ...(typeof change === "function" ? change(current) : change) });
    });

  // Checked by each tool call as it's made, not once per reply, so a change applies to replies
  // in progress. An unreadable file means asking.
  let autoApprove = (await saved().catch(() => null))?.autoApprove === true;
  appMode = async () => ((await saved().catch(() => null))?.mode === "spec" ? "spec" : "legacy");

  async function settings(): Promise<AiSettings> {
    const [{ providers: connected, models }, { model, efforts = {}, mode }] = await Promise.all([providers.list(), saved()]);
    // Only efforts their models still take.
    const picked = Object.fromEntries(Object.entries(efforts).filter(([id, effort]) => models.find((m) => m.id === id)?.efforts.includes(effort)));
    return {
      providers: connected,
      models,
      model: (models.find((m) => m.id === model) ?? models[0])?.id ?? null,
      autoApprove,
      efforts: picked,
      mode: mode === "spec" ? "spec" : "legacy",
    };
  }

  ipcMain.handle("ai:settings", () => settings());

  ipcMain.handle("ai:save-key", async (_event, provider: unknown, key: unknown) => {
    await providers.connect(String(provider), "key", { key: typeof key === "string" ? key : "" });
    return settings();
  });

  ipcMain.handle("providers:choices", () => providers.choices());

  ipcMain.handle("providers:connect", async (_event, id: unknown, method: unknown, values: unknown) => {
    const typed = values && typeof values === "object" ? Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
    await providers.connect(String(id), String(method) as ConnectMethod, typed);
    return settings();
  });

  ipcMain.handle("providers:disconnect", async (_event, id: unknown) => {
    await providers.disconnect(String(id));
    return settings();
  });

  ipcMain.handle("ai:set-model", async (_event, model: unknown) => {
    if (!(await settings()).models.some((m) => m.id === model)) throw new Error("Unknown model.");
    await save({ model: model as string });
    return settings();
  });

  ipcMain.handle("ai:set-effort", async (_event, model: unknown, effort: unknown) => {
    const option = (await settings()).models.find((m) => m.id === model);
    if (!option || !option.efforts.includes(effort as Effort)) throw new Error("Unknown effort.");
    await save((current) => ({ efforts: { ...current.efforts, [option.id]: effort as Effort } }));
    return settings();
  });

  ipcMain.handle("ai:set-mode", async (_event, mode: unknown) => {
    if (mode !== "legacy" && mode !== "spec") throw new Error("Unknown mode.");
    await save({ mode });
    return settings();
  });

  ipcMain.handle("ai:set-auto-approve", async (_event, on: unknown) => {
    await save({ autoApprove: on === true });
    autoApprove = on === true;
    if (autoApprove) allowWaiting();
    return settings();
  });

  ipcMain.handle("ai:answer", (_event, id: unknown, answer: unknown) => answerRequest(String(id), answer));

  // Only their names ever leave the main process.
  ipcMain.handle("env:names", (_event, projectId: unknown) => envVars.names(String(projectId)));
  ipcMain.handle("env:remove", async (_event, projectId: unknown, name: unknown) => {
    await envVars.remove(String(projectId), String(name));
    return envVars.names(String(projectId));
  });

  // Resolves once the reply has started streaming; rejects if it can't start (no key, say).
  ipcMain.handle("ai:reply", async (event, threadId: unknown) => {
    const id = String(threadId);
    if (replies.has(id)) throw new Error("Already replying.");
    const controller = new AbortController();
    replies.set(id, controller);
    failed.delete(id);
    starting.delete(id);
    const wasCut = cut.get(id);
    cut.delete(id);
    try {
      const thread = await store.thread(id);
      if (!thread) throw new Error("Chat not found.");
      // A reply to the user's message; or (a retry) going on from one cut off partway.
      const last = thread.messages.at(-1);
      if (last?.role !== "user" && last?.id !== wasCut) throw new Error("There's no message to reply to.");
      const { model: defaultModel, models, efforts, mode } = await settings();
      // The chat's own model, unless its provider's key has been cleared since.
      const modelId = models.some((m) => m.id === thread.model) ? thread.model : defaultModel;
      const option = models.find((m) => m.id === modelId);
      if (!option) throw new Error("Connect a provider in Settings to get replies.");
      const projectId = thread.projectId;
      const window = BrowserWindow.fromWebContents(event.sender);
      const notify = (what: string) => notifyWaiting(window, id, thread.title, what);
      // The [question] messages this reply's answered.
      const answered = new Set<string>();
      const ctx: ToolContext = {
        threadId: id,
        projectId,
        window,
        model: await providers.languageModel(option, efforts[option.id] ?? null, mockAi ? mockModel : undefined),
        signal: controller.signal,
        approve: (toolCallId, tool, summary) => {
          if (autoApprove) return Promise.resolve(true);
          notify(`${requestLabel({ kind: "approval", tool })}: ${summary}`);
          return requestApproval({ id: toolCallId, threadId: id, tool, summary }, controller.signal, onChange);
        },
        ask: (toolCallId, request) => {
          notify(requestLabel(request));
          return ask({ id: toolCallId, threadId: id, ...request }, controller.signal, onChange);
        },
        native: await nativeTools(option),
        notify,
        // Its own mode, or the app's.
        ...(await promptContext(thread, thread.mode ?? mode, option.id, window)),
        onItem: (item, status) => {
          if (status === "working") workingOn.set(id, item);
          else {
            if (workingOn.get(id) === item) workingOn.delete(id);
            doneIn.set(id, new Set([...(doneIn.get(id) ?? []), item]));
          }
        },
        items: async () => itemIds((await chatStore?.thread(id))?.messages ?? []),
        // As the spec shows them: the chat as saved, with the reply going where it took in the messages added as it ran.
        specItems: async () => {
          const saved = await chatStore?.thread(id);
          return saved ? specOf(logOf(saved, live.get(id)?.message ?? null), true, saved.notesDone) : [];
        },
        question: () => oldQuestion(id, answered),
        env: projectId
          ? {
              names: () => envVars.names(projectId),
              values: () => envVars.values(projectId),
              set: (name, value) => envVars.set(projectId, name, value),
            }
          : null,
      };
      streaming.add(id);
      onChange();
      void streamReply(event.sender, thread, option, ctx).finally(() => {
        replies.delete(id);
        streaming.delete(id);
        steerings.delete(id);
        workingOn.delete(id);
        doneIn.delete(id);
        live.delete(id);
        onChange();
        void settle(id);
      });
    } catch (err) {
      replies.delete(id);
      failed.add(id);
      throw err;
    }
  });

  /** A task's chat's branches: a chat in a project's worktree that isn't itself a task's branch. */
  /**
   * What a reply's system prompt says that's the chat's, as it is now: what a reply gets, and what
   * the chat shows as its system prompt.
   */
  async function promptContext(thread: Thread, mode: ChatMode, model: string, window: BrowserWindow | null): Promise<PromptContext> {
    return {
      cwd: thread.worktreePath,
      worktreeLabel: thread.worktreeLabel,
      // In spec mode, they read only what it shows them with its tools.
      spec: mode === "spec",
      // Its Tests tab shows the worktree's test suites, which the reply records and marks.
      tests: thread.worktreePath ? await readTests(thread.worktreePath) : null,
      // Read for each reply, so a change to them applies from the next one.
      instructions: thread.worktreePath ? instructionsPrompt(await instructionsIn(thread.worktreePath)) : null,
      branches: await taskOf(thread, model, window),
    };
  }

  // The system prompt the chat's next reply would have, for the user to read.
  ipcMain.handle("ai:system-prompt", async (_event, threadId: unknown) => {
    const thread = await store.thread(String(threadId));
    if (!thread) throw new Error("Chat not found.");
    const { model, models, mode } = await settings();
    const modelId = models.some((m) => m.id === thread.model) ? thread.model : model;
    return systemPrompt(await promptContext(thread, thread.mode ?? mode, modelId ?? "", null));
  });

  async function taskOf(thread: Thread, model: string, window: BrowserWindow | null) {
    if (!thread.projectId || !thread.worktreePath || (await isTaskBranch(store, thread.worktreePath))) return null;
    // A plain folder has no branches to start.
    if (!(await isRepository(thread.worktreePath))) return null;
    const repo = (await store.projects()).find((p) => p.id === thread.projectId)?.path;
    if (!repo) return null;
    return taskBranches({ store, repo, task: thread.worktreePath, projectId: thread.projectId, model, window, replying: replyingThreads, failed: replyFailed, onChange });
  }

  // The user's Stop, in a chat or a spec: the reply ends, and none starts for what it hadn't taken in.
  ipcMain.handle("ai:stop", (_event, threadId: unknown) => interrupt(String(threadId)));

  // The user's /compact: the chat compacted now, as near its model's window, saved as a message of its own (its summary),
  // which later replies go on from. The message, to show.
  ipcMain.handle("ai:compact", async (_event, threadId: unknown) => {
    const id = String(threadId);
    if (replies.has(id) || starting.has(id)) throw new Error("Wait for the reply to end, then compact.");
    const thread = await store.thread(id);
    if (!thread) throw new Error("Chat not found.");
    const { model: defaultModel, models, efforts, mode } = await settings();
    const option = models.find((m) => m.id === (models.some((m) => m.id === thread.model) ? thread.model : defaultModel));
    if (!option) throw new Error("Connect a provider in Settings to compact.");
    const { convertToModelMessages } = await import("ai");
    const { compaction, after } = compactedHistory(thread.messages.map((m) => ({ id: m.id, role: m.role, parts: (m.parts ?? [{ type: "text", text: m.text }]).map(fileAsText) })));
    const messages: ModelMessage[] = [...(compaction ? [checkpointMessage(compaction)] : []), ...(await convertToModelMessages(after, { ignoreIncompleteToolCalls: true }))];
    if (!hasHistory(messages)) throw new Error("Nothing to compact yet.");
    const window = await providers.windowOf(option);
    const summary = await summarize({
      model: await providers.languageModel(option, efforts[option.id] ?? null, mockAi ? mockModel : undefined),
      system: systemPrompt(await promptContext(thread, thread.mode ?? mode, option.id, null)),
      tools: {},
      messages,
      update: compaction !== null,
      budget: Math.max(ceiling(window ?? UNKNOWN_WINDOW), summaryRoom(window ?? UNKNOWN_WINDOW)),
      window,
    });
    const data: Compaction = { summary, recent: recentText(messages.slice(compaction ? 1 : 0), KEEP, !!compaction?.recent), kept: 0 };
    const message: Message = { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data } as UIMessage["parts"][number]], createdAt: Date.now() };
    await serialized(async () => {
      const saved = await store.thread(id);
      if (!saved) throw new Error("Chat not found.");
      saved.messages.push(message);
      await store.saveThread(saved);
    });
    onChange();
    return message;
  });

  /** Runs the agent loop, sending the reply's UI message chunks to the page, then null once it's saved. */
  async function streamReply(page: WebContents, thread: Thread, option: ModelOption, ctx: ToolContext): Promise<void> {
    const send = (chunk: UIMessageChunk | null) => {
      if (!page.isDestroyed()) page.send("ai:chunk", thread.id, chunk);
    };
    try {
      const { convertToModelMessages, experimental_createSteering, readUIMessageStream, stepCountIs, streamText, toUIMessageStream, wrapLanguageModel } = await import("ai");
      const tools = createTools(ctx, store);
      const history: UIMessage[] = thread.messages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: (m.parts ?? [{ type: "text", text: m.text }]).map(fileAsText),
      }));
      // A retry of a reply cut off partway goes on from it, the chat's last message: from its last whole step, for the model.
      const resumed = history.at(-1)?.role === "assistant" ? history.at(-1) : undefined;
      const sent = resumed ? [...history.slice(0, -1), ...wholeSteps(resumed)] : history;
      let erred = false;
      // Messages the user adds while it runs reach it between its steps (spec mode's).
      const steering = experimental_createSteering();
      steerings.set(thread.id, steering);
      const system = systemPrompt(ctx);
      // From the chat's latest compaction on: its summary in place of the chat before it (see compaction.ts).
      const { compaction, after } = compactedHistory(sent);
      let latest = compaction;
      const initial: ModelMessage[] = [...(compaction ? [checkpointMessage(compaction)] : []), ...(await convertToModelMessages(after, { tools, ignoreIncompleteToolCalls: true }))];
      // How big the request was when the chat's model last said: its last reply since the compaction, and what's come since.
      let lastMeasured = after.length - 1;
      while (lastMeasured >= 0 && (after[lastMeasured].role !== "assistant" || usageOf(thread, after[lastMeasured].id) === undefined)) lastMeasured--;
      const atStart = (messages: ModelMessage[]) =>
        lastMeasured >= 0
          ? usageOf(thread, after[lastMeasured].id)! + estimate(JSON.stringify(after.slice(lastMeasured + 1)))
          : estimateMessages(messages) + estimate(system) + estimate(JSON.stringify(Object.keys(tools)));
      const contextWindow = await providers.windowOf(option);
      /** The compactions made in this reply, by the step they came before: shown there, and saved with it. */
      const made = new Map<number, { id: string; data: Compaction }>();
      // The step going, the messages it was sent (and how many of the SDK's those stand for), and a compaction made for it
      // as its call was rejected as too long, which the SDK doesn't know of: what its next steps go on from.
      let step = 0;
      let current = initial;
      let currentFrom = initial.length;
      let replaced: { messages: ModelMessage[]; from: number } | null = null;
      let overflowed = false;
      let lastUsage: number | undefined;
      /** The chat compacted before step `at`'s call: the user's messages it's to answer (at the end) stay after the summary. */
      const compactNow = async (messages: ModelMessage[], at: number, rejected: number | null): Promise<ModelMessage[]> => {
        let pending = 0;
        while (pending < messages.length && messages[messages.length - 1 - pending].role === "user" && !isCheckpoint(messages[messages.length - 1 - pending])) pending++;
        const conversation = messages.slice(0, messages.length - pending);
        // Sent as it is while it fits the window less the summary's room (it's past the ceiling, compacted as it nears it);
        // rejected as too long, as text, at most a share of what was rejected.
        const cap = ceiling(contextWindow ?? UNKNOWN_WINDOW);
        const summary = await summarize({
          model: ctx.model,
          system,
          tools,
          messages: conversation,
          update: latest !== null,
          budget: rejected === null ? Math.max(cap, summaryRoom(contextWindow ?? UNKNOWN_WINDOW)) : Math.min(cap, Math.floor(rejected * SHRINK)),
          window: contextWindow,
          asText: rejected !== null,
          signal: ctx.signal,
        });
        const data: Compaction = { summary, recent: recentText(conversation.slice(isCheckpoint(conversation[0]) ? 1 : 0), KEEP, !!latest?.recent), kept: pending };
        latest = data;
        made.set(at, { id: randomUUID(), data });
        return [checkpointMessage(data), ...messages.slice(messages.length - pending)];
      };
      // Rejected as too long, once: the chat's compacted, as text, and the call made again (the SDK goes on from it after).
      const model = wrapLanguageModel({
        model: ctx.model as Parameters<typeof wrapLanguageModel>[0]["model"],
        middleware: {
          wrapStream: async ({ doStream, params }) => {
            // To a model that takes no images, a line in each one's place.
            const send = (prompt: typeof params.prompt) =>
              (ctx.model as unknown as { doStream(options: typeof params): ReturnType<typeof doStream> }).doStream({ ...params, prompt: textOnly.has(option.id) ? withoutImages(prompt) : prompt });
            try {
              try {
                return await (textOnly.has(option.id) ? send(params.prompt) : doStream());
              } catch (error) {
                // Refused for its images (whatever the catalog says it takes): sent again without them, and so from then on.
                if (textOnly.has(option.id) || !refusesImages(error)) throw error;
                textOnly.add(option.id);
                return await send(params.prompt);
              }
            } catch (error) {
              if (overflowed || !isOverflow(error)) throw error;
              overflowed = true;
              const compacted = await compactNow(current, step, estimateMessages(current) + estimate(system));
              replaced = { messages: compacted, from: currentFrom };
              const pending = compacted.length - 1;
              const prompt = [...params.prompt.filter((m) => m.role === "system"), { role: "user" as const, content: [{ type: "text" as const, text: checkpointText(compacted[0]) }] }, ...params.prompt.slice(params.prompt.length - pending)];
              return await send(prompt);
            }
          },
        },
      });
      const result = streamText({
        model,
        system,
        messages: initial,
        // Before each call: compacted, once the request's at the window less what's kept free (see compaction.ts); measured by
        // the last call's tokens, or at the reply's start, the chat's last reply's and what's come since.
        prepareStep: async ({ messages, steps, stepNumber }) => {
          step = stepNumber;
          let now = replaced ? [...replaced.messages, ...messages.slice(replaced.from)] : messages;
          let override = replaced !== null;
          replaced = null;
          // The last call's tokens and what's come since (its tools' results), or at the reply's start, as the chat last measured.
          const last = steps.at(-1);
          const size = () => (last ? (last.usage.inputTokens ?? 0) + (last.usage.outputTokens ?? 0) + estimate(JSON.stringify(last.toolResults)) : atStart(now));
          if (contextWindow && size() >= ceiling(contextWindow) && hasHistory(now)) {
            now = await compactNow(now, stepNumber, null);
            override = true;
          }
          // What the SDK goes on from after this step: these messages, if they're its, else its own.
          current = now;
          currentFrom = override ? now.length : messages.length;
          return override ? { messages: now } : undefined;
        },
        tools,
        // A reply ends once it has said it waits on the user; in spec mode, it goes on with the other items.
        stopWhen: [stepCountIs(MAX_STEPS), ({ steps }) => !ctx.spec && !!steps.at(-1)?.toolResults.some((result) => result.toolName === WAIT_TOOL)],
        experimental_steering: steering,
        // Its tools may have changed files: the sidebar's counts and the Changes tab catch up now.
        onStepFinish: ({ toolCalls, usage }) => {
          if (ctx.cwd && toolCalls.length > 0) worktreeChanged(ctx.cwd);
          lastUsage = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) || undefined;
        },
        abortSignal: ctx.signal,
        // Claude models other than Haiku hand turns their safety classifiers decline to a fallback model.
        providerOptions:
          option.provider === "anthropic" && option.id !== "claude-haiku-5-5"
            ? { anthropic: { fallbacks: "default" } }
            : undefined,
      });
      let declined = false;
      const chunks = toUIMessageStream({
        stream: result.stream,
        generateMessageId: randomUUID,
        sendReasoning: false,
        onError: (error) => {
          erred = true;
          return errorText(error);
        },
        // Going on from the reply cut off: it, and what's added to it.
        originalMessages: resumed ? [resumed] : undefined,
        // Where in the chat it began, messages after that added while it ran; and whether it goes on from the one before.
        messageMetadata: ({ part }) => (part.type === "start" ? { from: thread.messages.length, ...(resumed && { resumes: true }) } : undefined),
        onEnd: async ({ responseMessage, finishReason }) => {
          const reply = { ...responseMessage, parts: withCompactions(responseMessage.parts, made, resumed?.parts.length ?? 0) };
          const saved = await saveReply(thread.id, reply, thread.messages.length, !!resumed, lastUsage);
          if (saved && !erred) return;
          failed.add(thread.id);
          if (saved) cut.set(thread.id, saved);
          declined = !saved && finishReason === "content-filter";
        },
      });
      // The reply as the windows have it, kept here too as it grows (in a holder of its own: once it's ended, nothing's kept).
      const [toPage, toLive] = chunks.tee();
      const kept: { message: UIMessage | null } = { message: null };
      live.set(thread.id, kept);
      void (async () => {
        for await (const message of readUIMessageStream({ message: resumed, stream: toLive })) kept.message = message;
      })().catch(() => {});
      // A compaction shows in the reply where it was made: before the step it was made for.
      let steps = 0;
      for await (const chunk of toPage) {
        if (chunk.type === "start-step") {
          const compacted = made.get(steps++);
          if (compacted) send({ type: "data-compaction", id: compacted.id, data: compacted.data });
        }
        send(chunk);
      }
      if (declined) send({ type: "error", errorText: "The model declined to answer." });
    } catch (err) {
      failed.add(thread.id);
      send({ type: "error", errorText: errorText(err) });
    } finally {
      send(null);
    }
  }

  /**
   * Saves the reply's text and finished tool calls after the chat's first `from` messages, which
   * it began from (in place of the last of them, if it went on from it: `resumes`); the ID of the
   * last message it's saved as, or null when there's nothing to save. Messages added while it ran
   * go where it took them in, between its steps, splitting it, or after it.
   */
  async function saveReply(threadId: string, reply: UIMessage, from: number, resumes: boolean, usage?: number): Promise<string | null> {
    // A tool call cut off before its result (the reply was stopped) can't be sent back to a model.
    const parts = reply.parts.filter((part) => {
      if (part.type === "text") return part.text.trim() !== "";
      if (part.type === "step-start" || part.type === "steering-message" || part.type === "data-compaction") return true;
      if ("toolCallId" in part) return part.state === "output-available" || part.state === "output-error";
      return false;
    });
    if (!parts.some((part) => part.type !== "step-start" && part.type !== "steering-message")) return null;
    let last: string | null = null;
    // Read the thread again: it may have been renamed, archived or deleted while the reply
    // streamed. Serialized with the other writes to it, so neither overwrites the other.
    await serialized(async () => {
      const thread = await store.thread(threadId);
      if (!thread) return;
      const now = Date.now();
      const start = resumes ? from - 1 : from;
      const woven = weave(thread.messages.slice(from), parts).map((piece, i): Message => {
        if ("user" in piece) return piece.user;
        const text = piece.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
        last = i === 0 ? reply.id : `${reply.id}-${i}`;
        return { id: last, role: "assistant", text, parts: piece.parts, createdAt: now };
      });
      // How big the chat was as the model last saw it, with the reply's last piece: what the next reply's measured from.
      const newest = [...woven].reverse().find((m) => m.role === "assistant");
      if (newest && usage) newest.usage = usage;
      thread.messages = [...thread.messages.slice(0, start), ...woven];
      thread.updatedAt = now;
      await store.saveThread(thread);
    });
    return last;
  }
}

/**
 * The chat from its latest compaction on (a reply's "data-compaction" part): the compaction, and the messages after it,
 * the user's it went on from first (see compaction.ts).
 */
function compactedHistory(messages: UIMessage[]): { compaction: Compaction | null; after: UIMessage[] } {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts;
    const at = parts.map((part) => part.type).lastIndexOf("data-compaction");
    if (at < 0) continue;
    const compaction = (parts[at] as { data: Compaction }).data;
    const rest = parts.slice(at + 1);
    return {
      compaction,
      after: [...messages.slice(Math.max(0, i - compaction.kept), i), ...(rest.some((part) => part.type !== "step-start") ? [{ ...messages[i], parts: rest }] : []), ...messages.slice(i + 1)],
    };
  }
  return { compaction: null, after: messages };
}

/** How big the chat was as the model last saw it, in tokens, with a saved reply (or a piece of one): its last call's. */
const usageOf = (thread: Thread, id: string) => thread.messages.find((m) => m.id === id)?.usage;

/** A reply's parts with the compactions made in it, each before the step it was made for: the new steps', past the `from` parts it went on from. */
function withCompactions(parts: UIMessage["parts"], made: ReadonlyMap<number, { id: string; data: Compaction }>, from: number): UIMessage["parts"] {
  if (made.size === 0) return parts;
  const out = parts.slice(0, from);
  let steps = 0;
  for (const part of parts.slice(from)) {
    if (part.type === "step-start") {
      const compacted = made.get(steps++);
      if (compacted) out.push({ type: "data-compaction", id: compacted.id, data: compacted.data } as UIMessage["parts"][number]);
    }
    out.push(part);
  }
  return out;
}

/** A text file goes to the model as text: providers take few kinds of file (Anthropic plain text and PDFs, OpenAI PDFs). */
function fileAsText(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
  if (part.type !== "file" || !part.mediaType.startsWith("text/")) return part;
  const comma = part.url.indexOf(",");
  const data = part.url.slice(comma + 1);
  const text = part.url.slice(0, comma).endsWith(";base64") ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
  return { type: "text", text: `<attachment filename="${part.filename ?? ""}">\n${text}\n</attachment>` };
}

/**
 * A reply cut off partway, as the model goes on from it: up to its last whole step, one that ended
 * in tool calls with their results (the words of one cut off, it says again); none, if it has none.
 */
function wholeSteps(reply: UIMessage): UIMessage[] {
  const start = reply.parts.map((part) => part.type).lastIndexOf("step-start");
  const whole = reply.parts.slice(start + 1).some((part) => "toolCallId" in part && (part.state === "output-available" || part.state === "output-error"));
  const parts = whole ? reply.parts : reply.parts.slice(0, Math.max(start, 0));
  return parts.some((part) => part.type !== "step-start") ? [{ ...reply, parts }] : [];
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Tools Anthropic's and OpenAI's own APIs define: Claude's text editor (which Claude models are
 * trained on), and their web search, run on their servers (so not for the mock model, which
 * can't). Other providers' models get the app's own tools.
 */
async function nativeTools(option: ModelOption): Promise<NativeTools> {
  if (option.provider === "anthropic") {
    const { anthropic } = await import("@ai-sdk/anthropic");
    return { textEditor: anthropic.tools.textEditor_20250728, webSearch: mockAi ? undefined : anthropic.tools.webSearch_20250305({ maxUses: 5 }) };
  }
  if (option.provider === "openai") {
    const { openai } = await import("@ai-sdk/openai");
    return { webSearch: mockAi ? undefined : openai.tools.webSearch({}) };
  }
  return {};
}

/**
 * Streams sample Markdown quoting the last message, word by word. "fail" fails instead, and
 * "/tool <name> <json>" calls that tool and then reports its result, so checks can drive every tool.
 * Several "/tool" lines call each in turn.
 */
/** The mock's requests that have failed once ("/fail once"), by what they were asked. */
const failedOnce = new Set<string>();

async function mockModel(option: ModelOption): Promise<ProviderModel> {
  const [{ simulateReadableStream }, { MockLanguageModelV4 }] = await Promise.all([import("ai"), import("ai/test")]);
  // Its tokens, as a model would count them: a token about four characters, of the request (its input) and of its reply.
  let input = 0;
  let output = 0;
  const finish = (reason: "stop" | "tool-calls") => ({
    type: "finish" as const,
    finishReason: { unified: reason, raw: undefined },
    usage: {
      inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: output, text: output, reasoning: undefined },
    },
  });
  const words = (text: string) => [
    ...((output += Math.ceil(text.length / 4)), []),
    { type: "text-start" as const, id: "text" },
    ...text.split(/(?<= )/).map((delta) => ({ type: "text-delta" as const, id: "text", delta })),
    { type: "text-end" as const, id: "text" },
  ];
  return new MockLanguageModelV4({
    provider: option.provider,
    modelId: option.id,
    doStream: async ({ prompt, providerOptions, maxOutputTokens }) => {
      input = Math.ceil(JSON.stringify(prompt).length / 4);
      output = 0;
      const textOf = (m: (typeof prompt)[number]) => (typeof m.content === "string" ? m.content : m.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
      const compacted = prompt.some((m) => m.role === "user" && textOf(m).startsWith("<conversation-checkpoint>"));
      // This turn: the user's message, then each tool call so far and its result.
      const turn = prompt.slice(prompt.map((m) => m.role).lastIndexOf("user"));
      const [message] = turn;
      const said = message?.role === "user" ? message.content.map((part) => (part.type === "text" ? part.text : "")).join("") : "";
      // A spec's item, more for one or a reply to one: its words, past its number.
      const spoken = said.replace(/^\[(?:response(?: \d+| "[^"]*")?|add to \d+|question|\d+)\] ?/, "");
      if (spoken.trim() === "fail") throw new Error("The mock request failed.");
      // "fail long": as an unreachable API's does, a long error with a host's name in it, a long word.
      if (spoken.trim() === "fail long") throw new Error(`Failed after 3 attempts. Last error: Cannot connect to API: getaddrinfo ENOTFOUND ${"bedrock-runtime.us-east-1.amazonaws.com/".repeat(6)}`);
      // "/fail once", last: after its tool calls (if any), the request fails, as a dropped connection would; the first time only, so a retry goes on.
      const failOnce = /(?:^|\n)\/fail once\s*$/.test(spoken);
      const asked = failOnce ? spoken.replace(/(?:^|\n)\/fail once\s*$/, "") : spoken;
      // Asked for a summary (see compaction.ts): one in its template, of the user's words it was sent, as messages or as text.
      if (/You MUST summarize the conversation above|Update the existing checkpoint in the conversation above/.test(said)) {
        const asks = prompt.flatMap((m) => {
          if (m.role !== "user") return [];
          const text = textOf(m);
          if (text.startsWith("<conversation-checkpoint>")) return [];
          const before = text.split(/\n\n(?:You MUST summarize|Update the existing checkpoint)/)[0];
          if (before !== text) return [...before.matchAll(/^\[User\]: (.*)$/gm)].map((match) => match[1]);
          return /^(?:You MUST summarize|Update the existing checkpoint|The previous response did not)/.test(text) ? [] : [text];
        });
        const summary = [
          "## Objective",
          `- ${asks[0]?.slice(0, 60) ?? "(none)"}`,
          "",
          "## Important Context",
          `- Asked: ${asks.map((a) => a.replace(/^\[\w+(?: \d+)?\] /, "").slice(0, 40)).join(" | ")}`,
          ...(compacted ? ["- Updated from the checkpoint before"] : []),
          ...(/\n\n(?:You MUST summarize|Update the existing checkpoint)/.test(said) ? ["- Sent as text"] : []),
        ].join("\n");
        return { stream: simulateReadableStream({ initialDelayInMs: 50, chunkDelayInMs: 1, chunks: [...words(summary), finish("stop")] }) };
      }
      // "/overflow": rejected as too long, as a provider rejects a request past its window, until the chat's compacted.
      if (asked.trim().startsWith("/overflow") && !compacted) throw new Error("prompt is too long: 213000 tokens > 200000 maximum");
      // Going on from a summary, the chat compacted between its steps: says so, rather than quote it all.
      if (asked.startsWith("<conversation-checkpoint>")) {
        return { stream: simulateReadableStream({ initialDelayInMs: 50, chunkDelayInMs: 1, chunks: [...words(`**${option.label}** (mock) went on from the summary.`), finish("stop")] }) };
      }
      // "/messages": what it was sent, a line a message, for checks of what the model sees.
      if (asked.trim() === "/messages") {
        const lines = prompt.flatMap((m) => (m.role === "system" ? [] : [`${m.role}: ${textOf(m).replace(/\s+/g, " ").slice(0, 60)}`]));
        return { stream: simulateReadableStream({ initialDelayInMs: 50, chunkDelayInMs: 1, chunks: [...words(lines.join("\n\n")), finish("stop")] }) };
      }
      // "/system": the system prompt back, for checks of what the model is told.
      if (asked.trim() === "/system") {
        const system = prompt.flatMap((m) => (m.role === "system" ? [m.content] : [])).join("\n");
        return { stream: simulateReadableStream({ initialDelayInMs: 100, chunkDelayInMs: 1, chunks: [...words(system), finish("stop")] }) };
      }
      // "/no images": refuses a request with images in it as Bedrock does a model that takes none; else says how many it was
      // sent a line in place of.
      if (asked.trim() === "/no images") {
        const parts = prompt.flatMap((m) => (Array.isArray(m.content) ? (m.content as { type?: string; text?: string; output?: { type?: string; value?: unknown } }[]) : []));
        const all = parts.flatMap((p) => (p.type === "tool-result" && p.output?.type === "content" && Array.isArray(p.output.value) ? (p.output.value as typeof parts) : [p]));
        if (all.some(isImage)) throw new Error("This model doesn't support the image field for user messages. Remove image and try again.");
        const left = all.filter((p) => p.type === "text" && p.text === NO_IMAGE).length;
        return { stream: simulateReadableStream({ initialDelayInMs: 50, chunkDelayInMs: 1, chunks: [...words(`No images here: ${left} left out.`), finish("stop")] }) };
      }
      // "/options": the provider options the call was made with (the effort picked, say), for checks of what's sent.
      if (asked.trim() === "/options") {
        return { stream: simulateReadableStream({ initialDelayInMs: 100, chunkDelayInMs: 1, chunks: [...words(JSON.stringify(providerOptions ?? {})), finish("stop")] }) };
      }
      const calls = asked.trim().split(/\n(?=\/tool\s)/).map((line) => /^\/tool\s+(\w+)\s*([\s\S]*)$/.exec(line));
      const call = calls[0] && calls[turn.filter((m) => m.role === "tool").length];
      if (call) {
        return {
          stream: simulateReadableStream({
            initialDelayInMs: 100,
            chunkDelayInMs: 10,
            chunks: [
              { type: "tool-call" as const, toolCallId: `call-${randomUUID().slice(0, 8)}`, toolName: call[1], input: call[2].trim() || "{}" },
              finish("tool-calls"),
            ],
          }),
        };
      }
      if (failOnce && !failedOnce.has(said)) {
        failedOnce.add(said);
        throw new Error("Cannot connect to API: the mock's connection dropped.");
      }
      const last = turn.at(-1);
      if (last?.role === "tool") {
        const result = last.content.find((part) => part.type === "tool-result");
        const output = result && "output" in result ? result.output : null;
        return {
          stream: simulateReadableStream({
            initialDelayInMs: 100,
            chunkDelayInMs: 10,
            chunks: [...words(`Tool result: ${JSON.stringify(output).slice(0, 4000)}`), finish("stop")],
          }),
        };
      }
      const reply = [
        `**${option.label}** (mock) got:`,
        "",
        asked.replace(/^/gm, "> "),
        "",
        "- Streamed over IPC",
        "- Rendered as *Markdown*",
        "",
        "```ts",
        'const reply = "done";',
        "```",
        "",
        "```bash",
        "echo mock-run-button",
        "```",
        "",
        "| Provider | Model |",
        "| --- | --- |",
        `| ${({ anthropic: "Anthropic", openai: "OpenAI" } as Record<string, string>)[option.provider] ?? option.provider} | \`${option.id}\` |`,
        // What it was asked to write at most, when it was told.
        ...(maxOutputTokens ? ["", `At most ${maxOutputTokens} tokens.`] : []),
      ].join("\n");
      return {
        stream: simulateReadableStream({ initialDelayInMs: 300, chunkDelayInMs: 40, chunks: [...words(reply), finish("stop")] }),
      };
    },
  });
}
