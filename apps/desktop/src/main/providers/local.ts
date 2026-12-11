import { z } from "zod";
import { each, opt } from "../chats/shared";
import type { Env } from "./cloud";

/** A model runtime running on this computer, with an OpenAI-compatible API (as OpenCode finds them). */
export interface LocalRuntime {
  id: string;
  name: string;
  baseURL: string;
  models: string[];
}

const FRESH_MS = 30_000;
const Tags = z.object({ models: each(z.object({ name: z.string() })) });
const Shown = z.object({ capabilities: opt(z.array(z.unknown())) });
const Listed = z.object({ data: each(z.object({ id: z.string() })) });

async function json<T>(url: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return schema.parse(await response.json());
}

/** Ollama's address: OLLAMA_HOST's (as Ollama itself takes it), else its default. */
function ollamaAddress(env: Env): string {
  const host = env.OLLAMA_HOST?.trim();
  if (!host) return "http://127.0.0.1:11434";
  return (/^https?:\/\//.test(host) ? host : `http://${host}`).replace(/\/+$/, "");
}

/** Ollama's models that can call tools (each says what it can do), or all of them if it won't say. */
async function ollamaModels(address: string): Promise<string[]> {
  const names = (await json(`${address}/api/tags`, Tags)).models.map((m) => m.name);
  const tools = await Promise.all(
    names.map((model) => json(`${address}/api/show`, Shown, { method: "POST", body: JSON.stringify({ model }) }).then((shown) => shown.capabilities?.includes("tools") ?? true, () => true)),
  );
  return names.filter((_, i) => tools[i]);
}

const openAiModels = async (baseURL: string) => (await json(`${baseURL}/models`, Listed)).data.map((m) => m.id);

/**
 * Ollama, LM Studio and vLLM, while they're running here, with their models; looked for at most every 30 seconds. For
 * checks, only an Ollama at an OLLAMA_HOST given (never the developer's own).
 */
export class LocalRuntimes {
  private found: Promise<LocalRuntime[]> | null = null;
  private foundAt = 0;

  constructor(private readonly forChecks: boolean) {}

  get(env: Env): Promise<LocalRuntime[]> {
    if (!this.found || Date.now() - this.foundAt > FRESH_MS) {
      this.foundAt = Date.now();
      this.found = this.look(env);
    }
    return this.found;
  }

  private async look(env: Env): Promise<LocalRuntime[]> {
    if (this.forChecks && !env.OLLAMA_HOST) return [];
    const ollama = ollamaAddress(env);
    const candidates = [
      { id: "ollama", name: "Ollama", baseURL: `${ollama}/v1`, models: () => ollamaModels(ollama) },
      ...(this.forChecks
        ? []
        : [
            { id: "lmstudio", name: "LM Studio", baseURL: "http://127.0.0.1:1234/v1", models: () => openAiModels("http://127.0.0.1:1234/v1") },
            { id: "vllm", name: "vLLM", baseURL: "http://127.0.0.1:8000/v1", models: () => openAiModels("http://127.0.0.1:8000/v1") },
          ]),
    ];
    const runtimes = await Promise.all(
      candidates.map(async ({ models, ...runtime }) => {
        const listed = await models().catch((): string[] => []);
        return listed.length > 0 ? [{ ...runtime, models: listed }] : [];
      }),
    );
    return runtimes.flat();
  }
}
