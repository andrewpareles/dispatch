import { app, ipcMain, shell, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { LanguageModel, UIMessageChunk } from "ai";
import type { AiSettings, ModelOption, Provider, Thread } from "../shared/types";
import { serialized } from "./layout";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { readJson, writeJson, type Store } from "./store";

// `--mock-ai` is for automated checks: keys skip the system keychain (whose first use can
// prompt), and replies come from the AI SDK's mock model instead of a provider.
const mockAi = process.argv.includes("--mock-ai");

/**
 * The first one whose provider has a key is the default: Opus 5.5, Anthropic's recommended
 * model (Fable 5.1 is stronger but costs 2.5x as much), or the first OpenAI model.
 */
const MODELS: ModelOption[] = [
  { id: "claude-opus-5-5", provider: "anthropic", label: "Claude Opus 5.5" },
  { id: "claude-fable-5-1", provider: "anthropic", label: "Claude Fable 5.1" },
  { id: "claude-sonnet-5-5", provider: "anthropic", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", provider: "anthropic", label: "Claude Haiku 5.5" },
  { id: "gpt-6-astra", provider: "openai", label: "GPT-6 Astra" },
  { id: "gpt-6.1-sol", provider: "openai", label: "GPT-6.1 Sol" },
  { id: "gpt-6.1-terra", provider: "openai", label: "GPT-6.1 Terra" },
  { id: "gpt-6-luna", provider: "openai", label: "GPT-6 Luna" },
];

const PROVIDER_NAMES: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI" };

/** Replies being started or streamed, by thread ID. */
const replies = new Map<string, AbortController>();
/** Those that are streaming. */
const streaming = new Set<string>();

/** Chats with a reply in progress. */
export function replyingThreads(): string[] {
  return [...streaming];
}

export function isModel(id: unknown): id is string {
  return MODELS.some((m) => m.id === id);
}

/**
 * Settings → API keys and Chat, and assistant replies streamed to the page. `onChange` runs
 * when a reply starts or ends.
 */
export function registerAiIpc(store: Store, onChange: () => void): void {
  const secrets = new Secrets(path.join(store.dir, "api-keys.json"), mockAi ? fakeEncryptor : safeStorageEncryptor);
  const settingsFile = path.join(store.dir, "chat-settings.json");

  async function settings(): Promise<AiSettings> {
    const keys = await secrets.hints();
    const models = MODELS.filter((m) => keys[m.provider]);
    const saved = (await readJson<{ model?: string }>(settingsFile))?.model;
    return { keys, models, model: (models.find((m) => m.id === saved) ?? models[0])?.id ?? null };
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
    if (!MODELS.some((m) => m.id === model)) throw new Error("Unknown model.");
    await writeJson(settingsFile, { model });
    return settings();
  });

  // Resolves once the reply has started streaming; rejects if it can't start (no key, say).
  ipcMain.handle("ai:reply", async (event, threadId: unknown) => {
    const id = String(threadId);
    if (replies.has(id)) throw new Error("Already replying.");
    const controller = new AbortController();
    replies.set(id, controller);
    try {
      const thread = await store.thread(id);
      if (!thread) throw new Error("Chat not found.");
      if (thread.messages.at(-1)?.role !== "user") throw new Error("There's no message to reply to.");
      const { model: defaultModel, models } = await settings();
      // The chat's own model, unless its provider's key has been cleared since.
      const modelId = models.some((m) => m.id === thread.model) ? thread.model : defaultModel;
      const option = MODELS.find((m) => m.id === modelId);
      if (!option) throw new Error("Add an API key in Settings to get replies.");
      const apiKey = await secrets.get(option.provider).catch(() => null);
      if (!apiKey) throw new Error(`Couldn't read the ${PROVIDER_NAMES[option.provider]} key. Save it again in Settings.`);
      const model = await languageModel(option, apiKey);
      streaming.add(id);
      onChange();
      void streamReply(event.sender, thread, option, model, controller.signal).finally(() => {
        replies.delete(id);
        streaming.delete(id);
        onChange();
      });
    } catch (err) {
      replies.delete(id);
      throw err;
    }
  });

  ipcMain.handle("ai:stop", (_event, threadId: unknown) => {
    replies.get(String(threadId))?.abort();
  });

  /** Sends the reply's UI message chunks to the page, then null once it's saved. */
  async function streamReply(
    page: WebContents,
    thread: Thread,
    option: ModelOption,
    model: LanguageModel,
    abortSignal: AbortSignal,
  ): Promise<void> {
    const send = (chunk: UIMessageChunk | null) => {
      if (!page.isDestroyed()) page.send("ai:chunk", thread.id, chunk);
    };
    try {
      const { streamText, toUIMessageStream } = await import("ai");
      const result = streamText({
        model,
        messages: thread.messages.map((m) => ({ role: m.role, content: m.text })),
        abortSignal,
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
          const text = responseMessage.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
          if (text.trim()) await saveReply(thread.id, responseMessage.id, text);
          else declined = finishReason === "content-filter";
        },
      });
      for await (const chunk of chunks) send(chunk);
      if (declined) send({ type: "error", errorText: "The model declined to answer." });
    } catch (err) {
      send({ type: "error", errorText: errorText(err) });
    } finally {
      send(null);
    }
  }

  async function saveReply(threadId: string, messageId: string, text: string): Promise<void> {
    // Read the thread again: it may have been renamed, archived or deleted while the reply
    // streamed. Serialized with the other writes to it, so neither overwrites the other.
    await serialized(async () => {
      const thread = await store.thread(threadId);
      if (!thread) return;
      const now = Date.now();
      thread.messages.push({ id: messageId, role: "assistant", text, createdAt: now });
      thread.updatedAt = now;
      await store.saveThread(thread);
    });
  }

  // Links in replies open in the browser; the app window never navigates away.
  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openInBrowser(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event) => {
      event.preventDefault();
      openInBrowser(event.url);
    });
  });
}

function toProvider(value: unknown): Provider {
  if (value === "anthropic" || value === "openai") return value;
  throw new Error("Unknown provider.");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function openInBrowser(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

async function languageModel(option: ModelOption, apiKey: string): Promise<LanguageModel> {
  if (mockAi) return mockModel(option);
  if (option.provider === "anthropic") {
    const { createAnthropic } = await import("@ai-sdk/anthropic");
    return createAnthropic({ apiKey })(option.id);
  }
  const { createOpenAI } = await import("@ai-sdk/openai");
  return createOpenAI({ apiKey })(option.id);
}

/** Streams sample Markdown quoting the last message, word by word. The message "fail" fails instead. */
async function mockModel(option: ModelOption): Promise<LanguageModel> {
  const [{ simulateReadableStream }, { MockLanguageModelV4 }] = await Promise.all([import("ai"), import("ai/test")]);
  return new MockLanguageModelV4({
    provider: option.provider,
    modelId: option.id,
    doStream: async ({ prompt }) => {
      const last = prompt[prompt.length - 1];
      const asked = last?.role === "user" ? last.content.map((part) => (part.type === "text" ? part.text : "")).join("") : "";
      if (asked.trim() === "fail") throw new Error("The mock request failed.");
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
        "| Provider | Model |",
        "| --- | --- |",
        `| ${PROVIDER_NAMES[option.provider]} | \`${option.id}\` |`,
      ].join("\n");
      const usage = {
        inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 0, text: 0, reasoning: undefined },
      };
      return {
        stream: simulateReadableStream({
          initialDelayInMs: 300,
          chunkDelayInMs: 40,
          chunks: [
            { type: "text-start", id: "text" },
            ...reply.split(/(?<= )/).map((delta) => ({ type: "text-delta" as const, id: "text", delta })),
            { type: "text-end", id: "text" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ],
        }),
      };
    },
  });
}
