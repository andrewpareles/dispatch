import { BrowserWindow, ipcMain, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { LanguageModel, UIMessage, UIMessageChunk, wrapLanguageModel } from "ai";
import type { AiSettings, Effort, ModelOption, Provider, Thread } from "../shared/types";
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
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { readJson, writeJson, type Store } from "./store";

// `--mock-ai` is for automated checks: keys skip the system keychain (whose first use can
// prompt), and replies come from the AI SDK's mock model instead of a provider.
const mockAi = process.argv.includes("--mock-ai");

const LOW_TO_MAX: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * The first one whose provider has a key is the default: Opus 5.5, Anthropic's recommended
 * model (Fable 5.1 is stronger but costs 2.5x as much), or the first OpenAI model.
 *
 * Their efforts, from their providers' docs: these Claude models think from low to max, Opus 5.5
 * and Haiku 5.5 at medium unless told otherwise, Sonnet 5.5 and Fable 5.1 at high. The GPT-6
 * models think at medium unless told otherwise; Terra and Luna can also not reason at all.
 */
const MODELS: ModelOption[] = [
  { id: "claude-opus-5-5", provider: "anthropic", label: "Claude Opus 5.5", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "claude-fable-5-1", provider: "anthropic", label: "Claude Fable 5.1", efforts: LOW_TO_MAX, defaultEffort: "high" },
  { id: "claude-sonnet-5-5", provider: "anthropic", label: "Claude Sonnet 5.5", efforts: LOW_TO_MAX, defaultEffort: "high" },
  { id: "claude-haiku-5-5", provider: "anthropic", label: "Claude Haiku 5.5", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "gpt-6-astra", provider: "openai", label: "GPT-6 Astra", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "gpt-6.1-sol", provider: "openai", label: "GPT-6.1 Sol", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "gpt-6.1-terra", provider: "openai", label: "GPT-6.1 Terra", efforts: ["none", ...LOW_TO_MAX], defaultEffort: "medium" },
  { id: "gpt-6-luna", provider: "openai", label: "GPT-6 Luna", efforts: ["none", ...LOW_TO_MAX], defaultEffort: "medium" },
];

const PROVIDER_NAMES: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI" };

/** How many model calls a reply may make: each tool round trip is one. */
const MAX_STEPS = 50;

/** Replies being started or streamed, by thread ID. */
const replies = new Map<string, AbortController>();
/** Those that are streaming. */
const streaming = new Set<string>();
/** Chats whose last reply couldn't start, or ended in an error with nothing saved. */
const failed = new Set<string>();

/** Chats with a reply in progress. */
export function replyingThreads(): string[] {
  return [...streaming];
}

/** Whether the chat's last reply failed: it still ends with the user's message, and nothing's replying to it. */
export function replyFailed(threadId: string): boolean {
  return failed.has(threadId);
}

export function isModel(id: unknown): id is string {
  return MODELS.some((m) => m.id === id);
}

interface SavedSettings {
  model?: string;
  autoApprove?: boolean;
  /** The effort picked for each model, by its ID. */
  efforts?: Record<string, Effort>;
}

/**
 * Settings → API keys and Chat, and assistant replies streamed to the page. `onChange` runs
 * when a reply starts or ends, and when a tool call starts or stops waiting for the user.
 */
export async function registerAiIpc(store: Store, onChange: () => void): Promise<void> {
  const encryptor = mockAi ? fakeEncryptor : safeStorageEncryptor;
  const secrets = new Secrets(path.join(store.dir, "api-keys.json"), encryptor);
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
    const keys = await secrets.hints();
    const models = MODELS.filter((m) => keys[m.provider]);
    const { model, efforts = {} } = await saved();
    // Only efforts their models still take.
    const picked = Object.fromEntries(Object.entries(efforts).filter(([id, effort]) => MODELS.find((m) => m.id === id)?.efforts.includes(effort)));
    return { keys, models, model: (models.find((m) => m.id === model) ?? models[0])?.id ?? null, autoApprove, efforts: picked };
  }

  ipcMain.handle("ai:settings", () => settings());

  ipcMain.handle("ai:save-key", async (_event, provider: unknown, key: unknown) => {
    const value = typeof key === "string" ? key.trim() : "";
    if (!value) throw new Error("Key is empty.");
    await secrets.save(toProvider(provider), value);
    return settings();
  });

  ipcMain.handle("ai:clear-key", async (_event, provider: unknown) => {
    await secrets.clear(toProvider(provider));
    return settings();
  });

  ipcMain.handle("ai:set-model", async (_event, model: unknown) => {
    if (!isModel(model)) throw new Error("Unknown model.");
    await save({ model });
    return settings();
  });

  ipcMain.handle("ai:set-effort", async (_event, model: unknown, effort: unknown) => {
    const option = MODELS.find((m) => m.id === model);
    if (!option || !option.efforts.includes(effort as Effort)) throw new Error("Unknown effort.");
    await save((current) => ({ efforts: { ...current.efforts, [option.id]: effort as Effort } }));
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
    try {
      const thread = await store.thread(id);
      if (!thread) throw new Error("Chat not found.");
      if (thread.messages.at(-1)?.role !== "user") throw new Error("There's no message to reply to.");
      const { model: defaultModel, models, efforts } = await settings();
      // The chat's own model, unless its provider's key has been cleared since.
      const modelId = models.some((m) => m.id === thread.model) ? thread.model : defaultModel;
      const option = MODELS.find((m) => m.id === modelId);
      if (!option) throw new Error("Add an API key in Settings to get replies.");
      const apiKey = await secrets.get(option.provider).catch(() => null);
      if (!apiKey) throw new Error(`Couldn't read the ${PROVIDER_NAMES[option.provider]} key. Save it again in Settings.`);
      const projectId = thread.projectId;
      const window = BrowserWindow.fromWebContents(event.sender);
      const notify = (what: string) => notifyWaiting(window, id, thread.title, what);
      const ctx: ToolContext = {
        threadId: id,
        projectId,
        cwd: thread.worktreePath,
        worktreeLabel: thread.worktreeLabel,
        window,
        model: await languageModel(option, apiKey, efforts[option.id] ?? null),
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
        onChange();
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
      const { convertToModelMessages, stepCountIs, streamText, toUIMessageStream } = await import("ai");
      const tools = createTools(ctx, store);
      const history: UIMessage[] = thread.messages.map((m) => ({
        id: m.id,
        role: m.role,
        parts: (m.parts ?? [{ type: "text", text: m.text }]).map(fileAsText),
      }));
      const result = streamText({
        model: ctx.model,
        system: systemPrompt(ctx),
        messages: await convertToModelMessages(history, { tools, ignoreIncompleteToolCalls: true }),
        tools,
        // A reply ends once it has said it waits on the user.
        stopWhen: [stepCountIs(MAX_STEPS), ({ steps }) => !!steps.at(-1)?.toolResults.some((result) => result.toolName === WAIT_TOOL)],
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
        onEnd: async ({ responseMessage, finishReason }) => {
          if (await saveReply(thread.id, responseMessage)) return;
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

  /** Saves the reply's text and finished tool calls; false when there's nothing to save. */
  async function saveReply(threadId: string, reply: UIMessage): Promise<boolean> {
    // A tool call cut off before its result (the reply was stopped) can't be sent back to a model.
    const parts = reply.parts.filter((part) => {
      if (part.type === "text") return part.text.trim() !== "";
      if (part.type === "step-start") return true;
      if ("toolCallId" in part) return part.state === "output-available" || part.state === "output-error";
      return false;
    });
    if (!parts.some((part) => part.type !== "step-start")) return false;
    const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
    // Read the thread again: it may have been renamed, archived or deleted while the reply
    // streamed. Serialized with the other writes to it, so neither overwrites the other.
    await serialized(async () => {
      const thread = await store.thread(threadId);
      if (!thread) return;
      const now = Date.now();
      thread.messages.push({ id: reply.id, role: "assistant", text, parts, createdAt: now });
      thread.updatedAt = now;
      await store.saveThread(thread);
    });
    return true;
  }
}

function toProvider(value: unknown): Provider {
  if (value === "anthropic" || value === "openai") return value;
  throw new Error("Unknown provider.");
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
 * Tools the model's provider defines: Claude's text editor (which Claude models are trained on),
 * and the provider's web search, run on its servers (so not for the mock model, which can't).
 */
async function nativeTools(option: ModelOption): Promise<NativeTools> {
  if (option.provider === "anthropic") {
    const { anthropic } = await import("@ai-sdk/anthropic");
    return { textEditor: anthropic.tools.textEditor_20250728, webSearch: mockAi ? undefined : anthropic.tools.webSearch_20250305({ maxUses: 5 }) };
  }
  const { openai } = await import("@ai-sdk/openai");
  return { webSearch: mockAi ? undefined : openai.tools.webSearch({}) };
}

type ProviderModel = Parameters<typeof wrapLanguageModel>[0]["model"];

/**
 * The model, sending the effort picked for it with each call, its subagents' included; with none
 * picked, its provider's default for it applies.
 */
async function languageModel(option: ModelOption, apiKey: string, effort: Effort | null): Promise<LanguageModel> {
  const model: ProviderModel = mockAi
    ? await mockModel(option)
    : option.provider === "anthropic"
      ? (await import("@ai-sdk/anthropic")).createAnthropic({ apiKey })(option.id)
      : (await import("@ai-sdk/openai")).createOpenAI({ apiKey })(option.id);
  if (!effort) return model;
  const { defaultSettingsMiddleware, wrapLanguageModel } = await import("ai");
  const sent: Record<string, string> = option.provider === "anthropic" ? { effort } : { reasoningEffort: effort };
  return wrapLanguageModel({ model, middleware: defaultSettingsMiddleware({ settings: { providerOptions: { [option.provider]: sent } } }) });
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
    doStream: async ({ prompt, providerOptions }) => {
      // This turn: the user's message, then each tool call so far and its result.
      const turn = prompt.slice(prompt.map((m) => m.role).lastIndexOf("user"));
      const [message] = turn;
      const asked = message?.role === "user" ? message.content.map((part) => (part.type === "text" ? part.text : "")).join("") : "";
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
        `| ${PROVIDER_NAMES[option.provider]} | \`${option.id}\` |`,
      ].join("\n");
      return {
        stream: simulateReadableStream({ initialDelayInMs: 300, chunkDelayInMs: 40, chunks: [...words(reply), finish("stop")] }),
      };
    },
  });
}
