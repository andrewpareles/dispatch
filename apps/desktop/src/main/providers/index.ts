import path from "node:path";
import type { LanguageModel, wrapLanguageModel } from "ai";
import type { ConnectField, ConnectMethod, ConnectOption, Effort, ModelOption, ProviderChoice, ProviderStatus } from "../../shared/types";
import type { Secrets } from "../secrets";
import { readJson, writeJson } from "../store";
import { AGENTS, type Agent, type CliAgents, type Found, type Here } from "../cli-agents";
import { ModelCatalog, type Catalog, type CatalogModel, type CatalogProvider } from "./catalog";
import { awsProfiles, awsRegion, azureToken, bedrockModels, hasAzureCli, vertexLocation, vertexProject, vertexProjectFromEnv } from "./cloud";
import { LocalRuntimes, type LocalRuntime } from "./local";

export type ProviderModel = Parameters<typeof wrapLanguageModel>[0]["model"];
type Env = Record<string, string>;

const LOW_TO_MAX: Effort[] = ["low", "medium", "high", "xhigh", "max"];
const EFFORTS: Effort[] = ["none", ...LOW_TO_MAX];

/**
 * Anthropic's and OpenAI's own models, as the app lists them for their providers (the catalog's
 * older ones left out). The first one whose provider is connected is the default: Opus 5.5,
 * Anthropic's recommended model (Fable 5.1 is stronger but costs 2.5x as much), or the first
 * OpenAI model.
 *
 * Their efforts, from their providers' docs: these Claude models think from low to max, Opus 5.5
 * and Haiku 5.5 at medium unless told otherwise, Sonnet 5.5 and Fable 5.1 at high. The GPT-6
 * models think at medium unless told otherwise; Terra and Luna can also not reason at all.
 */
export const OWN_MODELS: ModelOption[] = [
  { id: "claude-opus-5-5", provider: "anthropic", label: "Claude Opus 5.5", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "claude-fable-5-1", provider: "anthropic", label: "Claude Fable 5.1", efforts: LOW_TO_MAX, defaultEffort: "high" },
  { id: "claude-sonnet-5-5", provider: "anthropic", label: "Claude Sonnet 5.5", efforts: LOW_TO_MAX, defaultEffort: "high" },
  { id: "claude-haiku-5-5", provider: "anthropic", label: "Claude Haiku 5.5", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "gpt-6-astra", provider: "openai", label: "GPT-6 Astra", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "gpt-6.1-sol", provider: "openai", label: "GPT-6.1 Sol", efforts: LOW_TO_MAX, defaultEffort: "medium" },
  { id: "gpt-6.1-terra", provider: "openai", label: "GPT-6.1 Terra", efforts: ["none", ...LOW_TO_MAX], defaultEffort: "medium" },
  { id: "gpt-6-luna", provider: "openai", label: "GPT-6 Luna", efforts: ["none", ...LOW_TO_MAX], defaultEffort: "medium" },
];

/** Anthropic and OpenAI, before (or without) the catalog. */
const BUILT_IN: Catalog = {
  anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: {} },
  openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: {} },
};

/** Listed first when connecting, in this order. */
const POPULAR = ["anthropic", "openai", "google", "amazon-bedrock", "google-vertex", "azure", "openrouter"];

/** The AI SDK packages the app has, so the providers it can talk to. */
const PACKAGES = new Set([
  "@ai-sdk/anthropic",
  "@ai-sdk/openai",
  "@ai-sdk/openai-compatible",
  "@ai-sdk/amazon-bedrock",
  "@ai-sdk/google",
  "@ai-sdk/google-vertex",
  "@ai-sdk/google-vertex/anthropic",
  "@ai-sdk/azure",
  "@ai-sdk/xai",
  "@ai-sdk/mistral",
  "@ai-sdk/groq",
  "@ai-sdk/cerebras",
  "@ai-sdk/togetherai",
  "@ai-sdk/deepinfra",
  "@ai-sdk/perplexity",
  "@ai-sdk/cohere",
  "@ai-sdk/gateway",
  "@openrouter/ai-sdk-provider",
]);

/** How a request is signed in, for an AI SDK package. */
interface Auth {
  apiKey?: string;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

/** An AI SDK package's provider for `id`, signed in with `auth`: a model from its ID. */
async function load(npm: string, id: string, { apiKey, baseURL, headers, fetch }: Auth): Promise<(modelId: string) => ProviderModel> {
  const common = { ...(apiKey !== undefined && { apiKey }), ...(baseURL && { baseURL }), ...(headers && { headers }), ...(fetch && { fetch }) };
  switch (npm) {
    case "@ai-sdk/anthropic":
      return (await import("@ai-sdk/anthropic")).createAnthropic(common);
    case "@ai-sdk/openai":
      return (await import("@ai-sdk/openai")).createOpenAI(common);
    case "@ai-sdk/openai-compatible": {
      if (!baseURL) throw new Error("This provider has no address.");
      const provider = (await import("@ai-sdk/openai-compatible")).createOpenAICompatible({ ...common, name: id, baseURL, includeUsage: true });
      return (modelId) => provider.chatModel(modelId);
    }
    case "@ai-sdk/google":
      return (await import("@ai-sdk/google")).createGoogleGenerativeAI(common);
    case "@ai-sdk/azure":
      return (await import("@ai-sdk/azure")).createAzure(common);
    case "@ai-sdk/xai":
      return (await import("@ai-sdk/xai")).createXai(common);
    case "@ai-sdk/mistral":
      return (await import("@ai-sdk/mistral")).createMistral(common);
    case "@ai-sdk/groq":
      return (await import("@ai-sdk/groq")).createGroq(common);
    case "@ai-sdk/cerebras":
      return (await import("@ai-sdk/cerebras")).createCerebras(common);
    case "@ai-sdk/togetherai":
      return (await import("@ai-sdk/togetherai")).createTogetherAI(common);
    case "@ai-sdk/deepinfra":
      return (await import("@ai-sdk/deepinfra")).createDeepInfra(common);
    case "@ai-sdk/perplexity":
      return (await import("@ai-sdk/perplexity")).createPerplexity(common);
    case "@ai-sdk/cohere":
      return (await import("@ai-sdk/cohere")).createCohere(common);
    case "@ai-sdk/gateway":
      return (await import("@ai-sdk/gateway")).createGateway(common);
    case "@openrouter/ai-sdk-provider": {
      const provider = (await import("@openrouter/ai-sdk-provider")).createOpenRouter({ ...common, headers: { "X-Title": "Dispatch", ...headers } });
      return (modelId) => provider.chat(modelId);
    }
    default:
      throw new Error(`The app can't talk to this provider (${npm}).`);
  }
}

/** The names in a `${VAR}` address. */
const templateVars = (address: string | undefined) => [...(address ?? "").matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]);

/** The address with its `${VAR}` parts filled in from `vars`, then the environment; null if one's missing. */
function fill(address: string | undefined, vars: Record<string, string>, env: Env): string | undefined | null {
  if (!address) return undefined;
  let missing = false;
  const filled = address.replace(/\$\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name] || env[name];
    if (!value) missing = true;
    return value ?? "";
  });
  return missing ? null : filled;
}

/** How a picked effort is sent: for the packages whose models take one. */
function effortOptions(npm: string, provider: string, effort: Effort): Record<string, Record<string, string>> | null {
  if (npm === "@ai-sdk/anthropic") return { anthropic: { effort } };
  if (npm === "@ai-sdk/openai") return { openai: { reasoningEffort: effort } };
  if (npm === "@ai-sdk/openai-compatible") return { [provider]: { reasoningEffort: effort } };
  return null;
}

/** A catalog model's efforts, where they can be sent and its provider's default (medium) is among them. */
function effortsOf(model: CatalogModel, npm: string): Pick<ModelOption, "efforts" | "defaultEffort"> {
  const named = EFFORTS.filter((e) => model.efforts?.includes(e));
  return effortOptions(npm, "", "medium") && named.includes("medium") ? { efforts: named, defaultEffort: "medium" } : { efforts: [] };
}

/** A model a provider has, and what makes it. */
interface Entry {
  option: ModelOption;
  modelId: string;
  npm: string;
  /** Its own address, where it isn't its provider's. */
  api?: string;
  /** The most tokens it writes in a reply, as the catalog has it. */
  output?: number;
  /** The most tokens a request to it can be, as the catalog has it. */
  window?: number;
}

/** A provider replies can come from, signed in. */
interface Connected {
  status: ProviderStatus;
  models: Entry[];
  make: (entry: Entry) => Promise<ProviderModel>;
}

/** What Settings saved for a provider: how it signs in and what was typed that isn't secret; or that it's not to be used. */
type Saved = { method: ConnectMethod; settings: Record<string, string> } | { hidden: true };

const KEY: ConnectField = { name: "key", label: "API key", secret: true };

/** A model of a coding agent run as its own program: its provider's entries carry this in place of a package. */
const AGENT_NPM = "cli-agent";

/** An agent's model, and the agent's own ID for it ("" for its default). */
export interface AgentModelOf {
  agent: Agent;
  found: Found;
  model: string;
}

/**
 * Model providers, as OpenCode has them: models.dev's catalog of providers and models, signed in
 * with an API key (or, for Amazon Bedrock, Google Vertex AI and Azure, the ways their clouds sign
 * in); found in the environment; Ollama, LM Studio and vLLM running on this computer; and any
 * OpenAI-compatible API. Saved in `providers.json`, their secrets encrypted with the keys.
 */
export class Providers {
  private readonly catalog: ModelCatalog;
  private readonly local: LocalRuntimes;
  private readonly file: string;
  private envOnce: Promise<Env> | null = null;
  private azureCli: Promise<boolean> | null = null;

  constructor(
    dir: string,
    private readonly secrets: Secrets,
    private readonly options: { mock: boolean; env: () => Promise<Env>; catalogFixture?: string; agents: CliAgents },
  ) {
    this.file = path.join(dir, "providers.json");
    this.catalog = new ModelCatalog(path.join(dir, "models.json"), PACKAGES, { fixture: options.catalogFixture, offline: options.mock });
    this.local = new LocalRuntimes(options.mock);
  }

  /**
   * The user's environment, as their shell has it. The cloud SDKs read theirs from the process,
   * so its AWS, Google Cloud and Azure variables are copied there (apps opened from the Dock
   * don't get them).
   */
  private env(): Promise<Env> {
    this.envOnce ??= this.options.env().then((env) => {
      if (!this.options.mock) {
        for (const [name, value] of Object.entries(env)) if (/^(AWS_|GOOGLE_|GCLOUD_|GCP_|CLOUDSDK_|AZURE_)/.test(name)) process.env[name] ??= value;
      }
      return env;
    });
    return this.envOnce;
  }

  private async saved(): Promise<Record<string, Saved>> {
    return (await readJson<Record<string, Saved>>(this.file)) ?? {};
  }

  private secret = async (name: string): Promise<string> => {
    const value = await this.secrets.get(name).catch(() => null);
    if (!value) throw new Error("Couldn't read a saved key. Connect the provider again in Settings.");
    return value;
  };

  /** What can be connected, and how: the catalog's providers (popular ones first), and any OpenAI-compatible API. */
  async choices(): Promise<ProviderChoice[]> {
    const [catalog, env] = await Promise.all([this.catalog.get(), this.env()]);
    const all = { ...BUILT_IN, ...catalog };
    const [profiles, project, azureCli] = await Promise.all([awsProfiles(env), vertexProject(env), (this.azureCli ??= hasAzureCli(env))]);
    const region: ConnectField = { name: "region", label: "Region", value: awsRegion(undefined, env) };
    const endpoint: ConnectField = { name: "baseURL", label: "Endpoint URL", optional: true, placeholder: "For a VPC endpoint" };
    const gcloud: ConnectOption = {
      method: "gcloud",
      label: "Google Cloud credentials (gcloud auth or the environment)",
      fields: [
        { name: "project", label: "Project", value: project },
        { name: "location", label: "Location", value: vertexLocation(undefined, env) },
      ],
    };
    const resource: ConnectField = { name: "resourceName", label: "Resource name", value: env.AZURE_RESOURCE_NAME || env.AZURE_COGNITIVE_SERVICES_RESOURCE_NAME };
    const methods = (p: CatalogProvider): ConnectOption[] => {
      switch (p.id) {
        case "amazon-bedrock":
          return [
            {
              method: "aws-profile",
              label: "AWS profile (SSO or named profile)",
              fields: [{ name: "profile", label: "Profile", options: profiles, value: env.AWS_PROFILE || (profiles.includes("default") ? "default" : profiles[0]) }, region, endpoint],
            },
            { method: "key", label: "Bedrock API key", fields: [{ ...KEY, label: "Bedrock API key" }, region, endpoint] },
            {
              method: "aws-keys",
              label: "Access keys",
              fields: [
                { name: "accessKeyId", label: "Access key ID" },
                { name: "secretAccessKey", label: "Secret access key", secret: true },
                { name: "sessionToken", label: "Session token", secret: true, optional: true },
                region,
                endpoint,
              ],
            },
          ];
        case "google-vertex":
          return [gcloud, { method: "key", label: "Vertex AI API key (express mode)", fields: [KEY] }];
        case "google-vertex-anthropic":
          return [gcloud];
        case "azure":
        case "azure-cognitive-services":
          return [
            { method: "key", label: "API key", fields: [KEY, resource] },
            ...(azureCli ? [{ method: "azure-cli" as const, label: "Microsoft Entra ID (Azure CLI)", fields: [resource] }] : []),
          ];
        default:
          return [{ method: "key", label: "API key", fields: [KEY, ...templateVars(p.api).map((name) => ({ name, label: name, value: env[name] }))] }];
      }
    };
    const rank = (id: string) => (POPULAR.includes(id) ? POPULAR.indexOf(id) : POPULAR.length);
    const choices = Object.values(all)
      .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
      .map((p) => ({ id: p.id, name: p.name, ...(POPULAR.includes(p.id) && { popular: true }), methods: methods(p) }));
    const custom: ProviderChoice = {
      id: "custom",
      name: "Other (OpenAI-compatible)",
      methods: [
        {
          method: "custom",
          label: "OpenAI-compatible API",
          fields: [
            { name: "name", label: "Name" },
            { name: "baseURL", label: "Base URL", placeholder: "http://localhost:8080/v1" },
            { ...KEY, optional: true },
            { name: "models", label: "Model IDs", placeholder: "Separated by commas" },
          ],
        },
      ],
    };
    // The coding agents, each signed in to in its own program, on the user's own plan.
    const agents: ProviderChoice[] = AGENTS.map((agent) => ({
      id: agent.id,
      name: agent.name,
      agent: true,
      methods: [{ method: "cli", label: `Your ${agent.name} sign-in`, fields: [], note: agent.signIn }],
    }));
    return [...agents, ...choices, custom];
  }

  /** Connects a provider, replacing how it was connected before. */
  async connect(id: string, method: ConnectMethod, values: Record<string, string>): Promise<void> {
    if (method === "cli") return this.connectAgent(id);
    const option = (await this.choices()).find((c) => c.id === id)?.methods.find((m) => m.method === method);
    if (!option) throw new Error("Unknown provider.");
    const value = (name: string) => (typeof values[name] === "string" ? values[name].trim() : "");
    for (const field of option.fields) if (!field.optional && !value(field.name)) throw new Error(`${field.label} is empty.`);
    let target = id;
    if (method === "custom") {
      if (!/^https?:\/\/\S+$/.test(value("baseURL"))) throw new Error("The base URL should start with http:// or https://.");
      const slug = value("name").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "api";
      target = `custom-${slug}`;
    }
    await this.secrets.clear(target, [`${target}:`]);
    const settings: Record<string, string> = {};
    for (const field of option.fields) {
      const typed = value(field.name);
      if (!typed) continue;
      if (field.secret) await this.secrets.save(field.name === "key" ? target : `${target}:${field.name}`, typed);
      else settings[field.name] = typed;
    }
    await writeJson(this.file, { ...(await this.saved()), [target]: { method, settings } });
  }

  /** A coding agent: looked for again, and offered from now on if it's here and signed in. */
  private async connectAgent(id: string): Promise<void> {
    const agent = AGENTS.find((a) => a.id === id);
    if (!agent) throw new Error("Unknown provider.");
    const here = await this.options.agents.lookAgain(id);
    if (!here) throw new Error(`${agent.name} isn't installed or signed in on this computer. ${agent.signIn}`);
    await writeJson(this.file, { ...(await this.saved()), [id]: { method: "cli", settings: {} } });
  }

  /** The agent a model is one of, if it's an agent's: what runs its replies, in place of a language model. */
  async agentFor(option: ModelOption): Promise<AgentModelOf | null> {
    const provider = (await this.connected()).find((c) => c.status.id === option.provider);
    const entry = provider?.models.find((m) => m.option.id === option.id);
    const agent = AGENTS.find((a) => a.id === option.provider);
    const here = (await this.options.agents.here())[option.provider];
    if (!entry || entry.npm !== AGENT_NPM || !agent || !here) return null;
    return { agent, found: here.found, model: entry.modelId };
  }

  /** Signs out of a provider, so its models aren't offered; even one found in the environment or running here. */
  async disconnect(id: string): Promise<void> {
    await this.secrets.clear(id, [`${id}:`]);
    const saved = await this.saved();
    if (id.startsWith("custom-")) delete saved[id];
    else saved[id] = { hidden: true };
    await writeJson(this.file, saved);
  }

  /** The providers replies can come from now, and their models: Anthropic's and OpenAI's first, so the default is one of theirs. */
  async list(): Promise<{ providers: ProviderStatus[]; models: ModelOption[] }> {
    const connected = await this.connected();
    return { providers: connected.map((c) => c.status), models: connected.flatMap((c) => c.models.map((m) => m.option)) };
  }

  /** The most tokens a request to the model can be, as the catalog has it; null, unknown. */
  async windowOf(option: ModelOption): Promise<number | null> {
    const provider = (await this.connected()).find((c) => c.status.id === option.provider);
    return provider?.models.find((m) => m.option.id === option.id)?.window ?? null;
  }

  /**
   * The model, signed in, sending the effort picked for it with each call (its subagents' too);
   * with none picked, its provider's default applies. `mock` (for checks) makes it instead.
   */
  async languageModel(option: ModelOption, effort: Effort | null, mock?: (option: ModelOption) => Promise<ProviderModel>): Promise<LanguageModel> {
    const provider = (await this.connected()).find((c) => c.status.id === option.provider);
    const entry = provider?.models.find((m) => m.option.id === option.id);
    if (!provider || !entry) throw new Error("Its provider isn't connected. Connect it in Settings.");
    const model = mock ? await mock(option) : await provider.make(entry);
    const sent = effort && option.efforts.includes(effort) ? effortOptions(entry.npm, option.provider, effort) : null;
    // Bedrock asks for no more than its own default unless told, too few tokens to write a big file in one tool call (the
    // call comes out cut off). Capped like Claude Code's, as Bedrock holds that many from the account's quota while it replies.
    const maxOutputTokens = entry.npm === "@ai-sdk/amazon-bedrock" && entry.output ? Math.min(entry.output, 32_000) : undefined;
    if (!sent && !maxOutputTokens) return model;
    const { defaultSettingsMiddleware, wrapLanguageModel } = await import("ai");
    return wrapLanguageModel({ model, middleware: defaultSettingsMiddleware({ settings: { ...(sent && { providerOptions: sent }), ...(maxOutputTokens && { maxOutputTokens }) } }) });
  }

  /** Every provider replies can come from now: saved in Settings, running here, or found in the environment. */
  private async connected(): Promise<Connected[]> {
    const [catalog, saved, hints, env] = await Promise.all([this.catalog.get(), this.saved(), this.secrets.hints(), this.env()]);
    const all = { ...BUILT_IN, ...catalog };
    const hidden = new Set(Object.entries(saved).flatMap(([id, s]) => ("hidden" in s ? [id] : [])));
    const found: Connected[] = [];
    const add = (c: Connected | null) => {
      if (c && c.models.length > 0 && !hidden.has(c.status.id) && !found.some((f) => f.status.id === c.status.id)) found.push(c);
    };
    // Saved in Settings; or, from before there was more than a key, a provider with a key.
    const ids = [...new Set([...Object.keys(saved), ...Object.keys(hints).filter((name) => !name.includes(":"))])].filter((id) => !hidden.has(id));
    const first = (id: string) => (id === "anthropic" ? 0 : id === "openai" ? 1 : 2);
    for (const id of ids.sort((a, b) => first(a) - first(b))) {
      const entry = saved[id];
      add(this.fromSaved(id, entry && "method" in entry ? entry : { method: "key", settings: {} }, all, hints, env));
    }
    for (const runtime of await this.local.get(env)) add(this.fromLocal(runtime));
    for (const p of Object.values(all).sort((a, b) => first(a.id) - first(b.id))) add(this.fromEnv(p, env));
    const agents = await this.options.agents.here();
    for (const agent of AGENTS) {
      const here = agents[agent.id];
      if (here) add(this.fromAgent(agent, here));
    }
    return found.sort((a, b) => first(a.status.id) - first(b.status.id));
  }

  /** A coding agent here and signed in: its models, run as its own turns (cli-agents), not made into language models. */
  private fromAgent(agent: Agent, here: Here): Connected {
    const efforts = (named: string[] | undefined) => EFFORTS.filter((e) => named?.includes(e));
    return {
      status: { id: agent.id, name: agent.name, how: here.found.how },
      models: here.models.map((m) => {
        const taken = efforts(m.efforts);
        const fallback = taken.includes("medium") ? "medium" : taken[0];
        const defaultEffort = taken.find((e) => e === m.defaultEffort) ?? fallback;
        return {
          option: { id: `${agent.id}/${m.id || "default"}`, provider: agent.id, label: m.label, efforts: taken, ...(defaultEffort && { defaultEffort }) },
          modelId: m.id,
          npm: AGENT_NPM,
        };
      }),
      make: () => Promise.reject(new Error(`${agent.name} runs as its own program, not as a model.`)),
    };
  }

  /** A provider's models: Anthropic's and OpenAI's own, else the catalog's (`ids` of them, if given), newest first. */
  private models(p: CatalogProvider, ids = Object.keys(p.models)): Entry[] {
    if (p.id === "anthropic" || p.id === "openai") {
      return OWN_MODELS.filter((m) => m.provider === p.id).map((option) => ({ option, modelId: option.id, npm: p.npm, ...(p.models[option.id]?.window && { window: p.models[option.id].window }) }));
    }
    const released = (id: string) => p.models[id]?.released ?? "";
    return [...ids].sort((a, b) => released(b).localeCompare(released(a))).flatMap((modelId) => {
      const model = p.models[modelId];
      if (!model) return [];
      const npm = model.npm ?? p.npm;
      return [
        { option: { id: `${p.id}/${modelId}`, provider: p.id, label: model.name, ...effortsOf(model, npm) }, modelId, npm, ...(model.api && { api: model.api }), ...(model.output && { output: model.output }), ...(model.window && { window: model.window }) },
      ];
    });
  }

  /** A provider signed in with an API key (the address filled in from `vars`), for its package. */
  private keyed(p: CatalogProvider, how: string, apiKey: () => Promise<string>, vars: Record<string, string>, env: Env): Connected | null {
    const baseURL = fill(p.api, vars, env);
    if (baseURL === null) return null;
    return {
      status: { id: p.id, name: p.name, how },
      models: this.models(p),
      make: async (entry) => {
        const address = entry.api ? fill(entry.api, vars, env) : baseURL;
        return (await load(entry.npm, p.id, { apiKey: await apiKey(), ...(address && { baseURL: address }) }))(entry.modelId);
      },
    };
  }

  private fromSaved(id: string, saved: { method: ConnectMethod; settings: Record<string, string> }, all: Catalog, hints: Record<string, string>, env: Env): Connected | null {
    const { method, settings } = saved;
    if (method === "custom") return this.custom(id, settings, hints[id]);
    const p = all[id];
    if (!p) return null;
    const key = () => this.secret(id);
    const hint = hints[id];
    switch (id) {
      case "amazon-bedrock": {
        const region = awsRegion(settings.region, env);
        if (method === "aws-profile") return this.bedrock(p, `AWS profile ${settings.profile} · ${region}`, region, settings.baseURL, { profile: settings.profile });
        if (method === "aws-keys") {
          return this.bedrock(p, `Access key ••••${(settings.accessKeyId ?? "").slice(-4)} · ${region}`, region, settings.baseURL, {
            keys: async () => ({
              accessKeyId: settings.accessKeyId ?? "",
              secretAccessKey: await this.secret(`${id}:secretAccessKey`),
              sessionToken: hints[`${id}:sessionToken`] ? await this.secret(`${id}:sessionToken`) : undefined,
            }),
          });
        }
        return hint ? this.bedrock(p, `Bedrock API key ••••${hint} · ${region}`, region, settings.baseURL, { apiKey: key }) : null;
      }
      case "google-vertex":
      case "google-vertex-anthropic":
        if (method === "key") return hint ? this.vertex(p, `Vertex AI API key ••••${hint}`, { apiKey: key }) : null;
        return this.vertex(p, `Google Cloud credentials · ${settings.project}`, { project: settings.project, location: vertexLocation(settings.location, env) });
      case "azure":
      case "azure-cognitive-services":
        if (method === "azure-cli") return this.azure(p, `Entra ID (Azure CLI) · ${settings.resourceName}`, settings.resourceName, null, env);
        return hint ? this.azure(p, `API key ••••${hint} · ${settings.resourceName}`, settings.resourceName, key, env) : null;
      default:
        return hint ? this.keyed(p, `API key ••••${hint}`, key, settings, env) : null;
    }
  }

  /** A provider found in the environment: its key's variable, or for the clouds, their own. */
  private fromEnv(p: CatalogProvider, env: Env): Connected | null {
    switch (p.id) {
      case "amazon-bedrock": {
        const region = awsRegion(undefined, env);
        if (env.AWS_BEARER_TOKEN_BEDROCK) return this.bedrock(p, `$AWS_BEARER_TOKEN_BEDROCK · ${region}`, region, undefined, { apiKey: async () => env.AWS_BEARER_TOKEN_BEDROCK });
        const ambient = ["AWS_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "AWS_CONTAINER_CREDENTIALS_FULL_URI"].find((name) => env[name]);
        return ambient ? this.bedrock(p, `$${ambient} · ${region}`, region, undefined, { profile: env.AWS_PROFILE }) : null;
      }
      case "google-vertex":
      case "google-vertex-anthropic": {
        const project = vertexProjectFromEnv(env);
        if (project) return this.vertex(p, `Google Cloud credentials · ${project}`, { project, location: vertexLocation(undefined, env) });
        return p.id === "google-vertex" && env.GOOGLE_VERTEX_API_KEY ? this.vertex(p, "$GOOGLE_VERTEX_API_KEY", { apiKey: async () => env.GOOGLE_VERTEX_API_KEY }) : null;
      }
      case "azure":
      case "azure-cognitive-services": {
        const name = ["AZURE_API_KEY", "AZURE_COGNITIVE_SERVICES_API_KEY"].find((n) => env[n]);
        const resource = env.AZURE_RESOURCE_NAME || env.AZURE_COGNITIVE_SERVICES_RESOURCE_NAME;
        return name && resource ? this.azure(p, `$${name} · ${resource}`, resource, async () => env[name], env) : null;
      }
      default: {
        const address = new Set(templateVars(p.api));
        const name = p.env.find((n) => !address.has(n) && env[n]);
        return name ? this.keyed(p, `$${name}`, async () => env[name], {}, env) : null;
      }
    }
  }

  private fromLocal(runtime: LocalRuntime): Connected {
    return {
      status: { id: runtime.id, name: runtime.name, how: "Running on this computer" },
      models: runtime.models.map((modelId) => ({
        option: { id: `${runtime.id}/${modelId}`, provider: runtime.id, label: modelId, efforts: [] },
        modelId,
        npm: "@ai-sdk/openai-compatible",
      })),
      make: async (entry) => (await load(entry.npm, runtime.id, { baseURL: runtime.baseURL }))(entry.modelId),
    };
  }

  /** Any OpenAI-compatible API: its address, its models, and a key if it takes one. */
  private custom(id: string, settings: Record<string, string>, hint: string | undefined): Connected | null {
    const modelIds = (settings.models ?? "").split(/[\s,]+/).filter(Boolean);
    if (!settings.baseURL) return null;
    return {
      status: { id, name: settings.name || id, how: settings.baseURL },
      models: modelIds.map((modelId) => ({ option: { id: `${id}/${modelId}`, provider: id, label: modelId, efforts: [] }, modelId, npm: "@ai-sdk/openai-compatible" })),
      make: async (entry) => (await load(entry.npm, id, { baseURL: settings.baseURL, ...(hint && { apiKey: await this.secret(id) }) }))(entry.modelId),
    };
  }

  /**
   * Amazon Bedrock in `region`: with a Bedrock API key, access keys, or else the AWS credential
   * chain (a profile's, SSO's, the environment's, a web identity's, a container's), looked up
   * again for each request, so `aws sso login` applies without a restart.
   */
  private bedrock(
    p: CatalogProvider,
    how: string,
    region: string,
    baseURL: string | undefined,
    auth: { apiKey?: () => Promise<string>; keys?: () => Promise<{ accessKeyId: string; secretAccessKey: string; sessionToken?: string }>; profile?: string },
  ): Connected {
    return {
      status: { id: p.id, name: p.name, how },
      models: this.models(p, bedrockModels(Object.keys(p.models), region)),
      make: async (entry) => {
        const { createAmazonBedrock } = await import("@ai-sdk/amazon-bedrock");
        const where = { region, ...(baseURL && { baseURL }) };
        if (auth.apiKey) return createAmazonBedrock({ ...where, apiKey: await auth.apiKey() })(entry.modelId);
        if (auth.keys) return createAmazonBedrock({ ...where, ...(await auth.keys()) })(entry.modelId);
        const { fromNodeProviderChain } = await import("@aws-sdk/credential-providers");
        const chain = fromNodeProviderChain({ ignoreCache: true, ...(auth.profile && { profile: auth.profile }) });
        return createAmazonBedrock({
          ...where,
          credentialProvider: async () => {
            const { accessKeyId, secretAccessKey, sessionToken } = await chain();
            return { accessKeyId, secretAccessKey, sessionToken };
          },
        })(entry.modelId);
      },
    };
  }

  /** Google Vertex AI: in a project and location, with Google Cloud credentials (application default credentials); or in express mode, with an API key. */
  private vertex(p: CatalogProvider, how: string, auth: { project?: string; location?: string; apiKey?: () => Promise<string> }): Connected {
    return {
      status: { id: p.id, name: p.name, how },
      models: this.models(p),
      make: async (entry) => {
        const where = auth.apiKey ? { apiKey: await auth.apiKey() } : { project: auth.project, location: auth.location };
        if (entry.npm === "@ai-sdk/google-vertex/anthropic") return (await import("@ai-sdk/google-vertex/anthropic")).createVertexAnthropic(where)(entry.modelId);
        return (await import("@ai-sdk/google-vertex")).createVertex(where)(entry.modelId);
      },
    };
  }

  /** Azure OpenAI in a resource: with an API key, or (`apiKey` null) Microsoft Entra ID tokens from the Azure CLI. */
  private azure(p: CatalogProvider, how: string, resourceName: string | undefined, apiKey: (() => Promise<string>) | null, env: Env): Connected | null {
    if (!resourceName) return null;
    // Entra ID: a bearer token in place of the api-key header.
    const entra: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      headers.delete("api-key");
      headers.set("Authorization", `Bearer ${await azureToken(env)}`);
      return fetch(input, { ...init, headers });
    };
    return {
      status: { id: p.id, name: p.name, how },
      models: this.models(p),
      make: async (entry) => {
        const { createAzure } = await import("@ai-sdk/azure");
        return createAzure({ resourceName, ...(apiKey ? { apiKey: await apiKey() } : { apiKey: "entra-id", fetch: entra }) })(entry.modelId);
      },
    };
  }
}
