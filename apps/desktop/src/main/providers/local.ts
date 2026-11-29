/** A model runtime running on this computer, with an OpenAI-compatible API (as OpenCode finds them). */
export interface LocalRuntime {
  id: string;
  name: string;
  /** Its OpenAI-compatible API's address. */
  baseURL: string;
  models: string[];
}

/** How long what was found is used before looking again. */
const FRESH_MS = 30_000;

const json = async (url: string, init?: RequestInit): Promise<unknown> => {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
};

/** Ollama's address: OLLAMA_HOST's (as Ollama itself takes it), else its default. */
function ollamaAddress(env: Record<string, string>): string {
  const host = env.OLLAMA_HOST?.trim();
  if (!host) return "http://127.0.0.1:11434";
  const url = /^https?:\/\//.test(host) ? host : `http://${host}`;
  return url.replace(/\/+$/, "");
}

/** Ollama's models that can call tools (each says what it can do), or all of them if it won't say. */
async function ollamaModels(address: string): Promise<string[]> {
  const tags = (await json(`${address}/api/tags`)) as { models?: { name?: unknown }[] };
  const names = (tags.models ?? []).map((m) => m.name).filter((n): n is string => typeof n === "string");
  const tools = await Promise.all(
    names.map(async (model) => {
      try {
        const shown = (await json(`${address}/api/show`, { method: "POST", body: JSON.stringify({ model }) })) as { capabilities?: unknown };
        return !Array.isArray(shown.capabilities) || shown.capabilities.includes("tools");
      } catch {
        return true;
      }
    }),
  );
  return names.filter((_, i) => tools[i]);
}

/** An OpenAI-compatible server's models. */
async function openAiModels(baseURL: string): Promise<string[]> {
  const listed = (await json(`${baseURL}/models`)) as { data?: { id?: unknown }[] };
  return (listed.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
}

/**
 * Ollama, LM Studio and vLLM, while they're running here, with their models; looked for at most
 * every 30 seconds. For checks, only an Ollama at an OLLAMA_HOST given (never the developer's own).
 */
export class LocalRuntimes {
  private found: Promise<LocalRuntime[]> | null = null;
  private foundAt = 0;

  constructor(private readonly forChecks: boolean) {}

  get(env: Record<string, string>): Promise<LocalRuntime[]> {
    if (!this.found || Date.now() - this.foundAt > FRESH_MS) {
      this.foundAt = Date.now();
      this.found = this.look(env);
    }
    return this.found;
  }

  private async look(env: Record<string, string>): Promise<LocalRuntime[]> {
    if (this.forChecks && !env.OLLAMA_HOST) return [];
    const ollama = ollamaAddress(env);
    const candidates: { id: string; name: string; baseURL: string; models: () => Promise<string[]> }[] = [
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
        try {
          const listed = await models();
          return listed.length > 0 ? { ...runtime, models: listed } : null;
        } catch {
          return null;
        }
      }),
    );
    return runtimes.filter((r): r is LocalRuntime => r !== null);
  }
}
