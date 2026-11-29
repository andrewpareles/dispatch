import { BrowserWindow, ipcMain, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Experimental_Steering as Steering, UIMessage, UIMessageChunk } from "ai";
import { itemIds, parseSpec, weave } from "../shared/spec";
import { open, savedLog, specOf } from "../shared/specState";
import type { AiSettings, ChatMode, ConnectMethod, Effort, Message, ModelOption, Thread } from "../shared/types";
import { requestLabel } from "../shared/waiting";
import { createTools, systemPrompt, type NativeTools, type ToolContext } from "./agent";
import { WAIT_TOOL } from "./agent/user";
import { EnvVars } from "./envVars";
import { instructionsIn, instructionsPrompt } from "./instructions";
import { isTaskBranch, taskBranches } from "./branches";
import { notifyWaiting } from "./notify";
import { serialized } from "./layout";
import { allowWaiting, answerRequest, ask, requestApproval } from "./requests";
import { worktreeChanged } from "./status";
import { readTests } from "./tests";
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
/** Chats whose last reply couldn't start, or ended in an error with nothing saved. */
const failed = new Set<string>();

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
/** Chats whose reply was stopped for an item the user paused or revoked. */
const stopped = new Set<string>();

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
 * going, if there is one, else in a reply of its own. Pausing or revoking an item takes it out of
 * the agent's hands: with no reply going, nothing need be told; the item the reply is on stops it
 * then and there (see `settle` for what's next).
 */
export function specSent(threadId: string, message: Message): void {
  const spec = parseSpec(message.text);
  const stops = spec?.kind === "action" && spec.action !== "resume";
  // Replied about or added to, an item the reply said it finished is open again (see specOf).
  if ((spec?.kind === "response" || spec?.kind === "add") && spec.id !== null) doneIn.get(threadId)?.delete(spec.id);
  const reply = replies.get(threadId);
  if (!reply) {
    if (!stops) replyTo(threadId);
    return;
  }
  void (async () => {
    if (stops && spec.id === (await workingItem(threadId, message.id))) {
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
 * gets a reply of its own if it's for the agent: a new item, a reply about one, one resumed (not
 * one paused or revoked). And if it was stopped for an item paused or revoked, the spec's other
 * items get one, if any are left to do.
 */
async function settle(threadId: string): Promise<void> {
  const wasStopped = stopped.delete(threadId);
  if (failed.has(threadId)) return;
  const messages = (await chatStore?.thread(threadId))?.messages ?? [];
  const after = messages.slice(messages.map((m) => m.role).lastIndexOf("assistant") + 1);
  const forAgent = after.some((m) => {
    const spec = m.role === "user" ? parseSpec(m.text) : null;
    return !!spec && !(spec.kind === "action" && spec.action !== "resume");
  });
  if (forAgent || (wasStopped && specOf(savedLog(messages), false).some(open))) replyTo(threadId);
}

/** Chats with a reply in progress. */
export function replyingThreads(): string[] {
  return [...streaming];
}

/** Whether the chat's last reply failed: it still ends with the user's message, and nothing's replying to it. */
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
      mode: mode === "spec" || mode === "tests" ? mode : "legacy",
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
    if (mode !== "legacy" && mode !== "spec" && mode !== "tests") throw new Error("Unknown mode.");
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
    try {
      const thread = await store.thread(id);
      if (!thread) throw new Error("Chat not found.");
      if (thread.messages.at(-1)?.role !== "user") throw new Error("There's no message to reply to.");
      const { model: defaultModel, models, efforts, mode } = await settings();
      // The chat's own model, unless its provider's key has been cleared since.
      const modelId = models.some((m) => m.id === thread.model) ? thread.model : defaultModel;
      const option = models.find((m) => m.id === modelId);
      if (!option) throw new Error("Connect a provider in Settings to get replies.");
      const projectId = thread.projectId;
      const window = BrowserWindow.fromWebContents(event.sender);
      const notify = (what: string) => notifyWaiting(window, id, thread.title, what);
      const ctx: ToolContext = {
        threadId: id,
        projectId,
        cwd: thread.worktreePath,
        worktreeLabel: thread.worktreeLabel,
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
        // In spec mode, they read only what it shows them with its tools.
        spec: mode === "spec",
        onItem: (item, status) => {
          if (status === "working") workingOn.set(id, item);
          else {
            if (workingOn.get(id) === item) workingOn.delete(id);
            doneIn.set(id, new Set([...(doneIn.get(id) ?? []), item]));
          }
        },
        items: async () => itemIds((await chatStore?.thread(id))?.messages ?? []),
        // In tests mode, they see the worktree's test suites, which the reply records and marks.
        tests: mode === "tests" && thread.worktreePath ? await readTests(thread.worktreePath) : null,
        // Read for each reply, so a change to them applies from the next one.
        instructions: thread.worktreePath ? instructionsPrompt(await instructionsIn(thread.worktreePath)) : null,
        branches: await taskOf(thread, option.id, window),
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
  async function taskOf(thread: Thread, model: string, window: BrowserWindow | null) {
    if (!thread.projectId || !thread.worktreePath || (await isTaskBranch(store, thread.worktreePath))) return null;
    const repo = (await store.projects()).find((p) => p.id === thread.projectId)?.path;
    if (!repo) return null;
    return taskBranches({ store, repo, task: thread.worktreePath, projectId: thread.projectId, model, window, replying: replyingThreads, failed: replyFailed, onChange });
  }

  ipcMain.handle("ai:stop", (_event, threadId: unknown) => {
    replies.get(String(threadId))?.abort();
  });

  /** Runs the agent loop, sending the reply's UI message chunks to the page, then null once it's saved. */
  async function streamReply(page: WebContents, thread: Thread, option: ModelOption, ctx: ToolContext): Promise<void> {
    const send = (chunk: UIMessageChunk | null) => {
      if (!page.isDestroyed()) page.send("ai:chunk", thread.id, chunk);
    };
    try {
      const { convertToModelMessages, experimental_createSteering, stepCountIs, streamText, toUIMessageStream } = await import("ai");
      const tools = createTools(ctx, store);
      const history: UIMessage[] = thread.messages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: (m.parts ?? [{ type: "text", text: m.text }]).map(fileAsText),
      }));
      // Messages the user adds while it runs reach it between its steps (spec mode's).
      const steering = experimental_createSteering();
      steerings.set(thread.id, steering);
      const result = streamText({
        model: ctx.model,
        system: systemPrompt(ctx),
        messages: await convertToModelMessages(history, { tools, ignoreIncompleteToolCalls: true }),
        tools,
        // A reply ends once it has said it waits on the user; in spec mode, it goes on with the other items.
        stopWhen: [stepCountIs(MAX_STEPS), ({ steps }) => !ctx.spec && !!steps.at(-1)?.toolResults.some((result) => result.toolName === WAIT_TOOL)],
        experimental_steering: steering,
        // Its tools may have changed files: the sidebar's counts and the Changes tab catch up now.
        onStepFinish: ({ toolCalls }) => {
          if (ctx.cwd && toolCalls.length > 0) worktreeChanged(ctx.cwd);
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
        onError: errorText,
        // Where in the chat it began: messages after that were added while it ran.
        messageMetadata: ({ part }) => (part.type === "start" ? { from: thread.messages.length } : undefined),
        onEnd: async ({ responseMessage, finishReason }) => {
          if (await saveReply(thread.id, responseMessage, thread.messages.length)) return;
          failed.add(thread.id);
          declined = finishReason === "content-filter";
        },
      });
      for await (const chunk of chunks) send(chunk);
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
   * it began from; false when there's nothing to save. Messages added while it ran go where it
   * took them in, between its steps, splitting it, or after it.
   */
  async function saveReply(threadId: string, reply: UIMessage, from: number): Promise<boolean> {
    // A tool call cut off before its result (the reply was stopped) can't be sent back to a model.
    const parts = reply.parts.filter((part) => {
      if (part.type === "text") return part.text.trim() !== "";
      if (part.type === "step-start" || part.type === "steering-message") return true;
      if ("toolCallId" in part) return part.state === "output-available" || part.state === "output-error";
      return false;
    });
    if (!parts.some((part) => part.type !== "step-start" && part.type !== "steering-message")) return false;
    // Read the thread again: it may have been renamed, archived or deleted while the reply
    // streamed. Serialized with the other writes to it, so neither overwrites the other.
    await serialized(async () => {
      const thread = await store.thread(threadId);
      if (!thread) return;
      const now = Date.now();
      const woven = weave(thread.messages.slice(from), parts).map((piece, i): Message => {
        if ("user" in piece) return piece.user;
        const text = piece.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
        return { id: i === 0 ? reply.id : `${reply.id}-${i}`, role: "assistant", text, parts: piece.parts, createdAt: now };
      });
      thread.messages = [...thread.messages.slice(0, from), ...woven];
      thread.updatedAt = now;
      await store.saveThread(thread);
    });
    return true;
  }
}

/** A text file goes to the model as text: providers take few kinds of file (Anthropic plain text and PDFs, OpenAI PDFs). */
function fileAsText(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
  if (part.type !== "file" || !part.mediaType.startsWith("text/")) return part;
  const comma = part.url.indexOf(",");
  const data = part.url.slice(comma + 1);
  const text = part.url.slice(0, comma).endsWith(";base64") ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
  return { type: "text", text: `<attachment filename="${part.filename ?? ""}">\n${text}\n</attachment>` };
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
async function mockModel(option: ModelOption): Promise<ProviderModel> {
  const [{ simulateReadableStream }, { MockLanguageModelV4 }] = await Promise.all([import("ai"), import("ai/test")]);
  const usage = {
    inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 0, text: 0, reasoning: undefined },
  };
  const finish = (reason: "stop" | "tool-calls") => ({ type: "finish" as const, finishReason: { unified: reason, raw: undefined }, usage });
  const words = (text: string) => [
    { type: "text-start" as const, id: "text" },
    ...text.split(/(?<= )/).map((delta) => ({ type: "text-delta" as const, id: "text", delta })),
    { type: "text-end" as const, id: "text" },
  ];
  return new MockLanguageModelV4({
    provider: option.provider,
    modelId: option.id,
    doStream: async ({ prompt, providerOptions, maxOutputTokens }) => {
      // This turn: the user's message, then each tool call so far and its result.
      const turn = prompt.slice(prompt.map((m) => m.role).lastIndexOf("user"));
      const [message] = turn;
      const said = message?.role === "user" ? message.content.map((part) => (part.type === "text" ? part.text : "")).join("") : "";
      // A spec's item, more for one or a reply to one: its words, past its number.
      const asked = said.replace(/^\[(?:response(?: \d+)?|add to \d+|\d+)\] ?/, "");
      if (asked.trim() === "fail") throw new Error("The mock request failed.");
      // "/system": the system prompt back, for checks of what the model is told.
      if (asked.trim() === "/system") {
        const system = prompt.flatMap((m) => (m.role === "system" ? [m.content] : [])).join("\n");
        return { stream: simulateReadableStream({ initialDelayInMs: 100, chunkDelayInMs: 1, chunks: [...words(system), finish("stop")] }) };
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
