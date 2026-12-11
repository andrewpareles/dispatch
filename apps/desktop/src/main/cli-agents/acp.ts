import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { AcpTurn } from "./acp-turn";
import { stdioServer } from "./bridge";
import { findProgram, newestFirst, RpcProcess, within, type Json } from "./rpc";
import { agentEnv, messageOf, type Agent, type AgentModel, type AgentTurn, type Found } from "./types";

/**
 * Agents that speak the Agent Client Protocol (agentclientprotocol.com), as the ACP registry, Conductor and Paradev run
 * them: the program the user installed and signed in to, started as its ACP server, one per turn, in the chat's worktree.
 * The app's system prompt goes before the conversation's first message (in its system prompt, where the agent takes one),
 * its tools are an MCP server of the session's, and each of the agent's own asks before a change goes to the user. Its own
 * tools stay: ACP has no way to turn them off.
 */

export interface AcpSpec {
  id: string;
  name: string;
  /** Its program's names, looked for on PATH and where installers put programs. */
  programs: string[];
  /** What starts its ACP server. */
  args: string[];
  /** More places its program might be (Conductor's copies, say), newest first. */
  places?: (home: string) => string[];
  /** How it's signed in, for Settings ("Google account"). */
  how: string;
  signIn: string;
  /** Variables that'd sign it in some other way than its own login. */
  drop?: string[];
}

/** Other agents' variables: never passed on. */
const OTHERS = ["CLAUDE", "ANTHROPIC_", "CODEX_"];
const ASK_MS = 30_000;
const CANCEL_MS = 3000;

const Capabilities = z.object({
  loadSession: z.boolean().optional(),
  mcpCapabilities: z.object({ http: z.boolean().optional() }).optional(),
  sessionCapabilities: z.object({ resume: z.unknown().optional() }).optional(),
  _meta: z.object({ antigravity: z.object({ systemPrompt: z.object({ append: z.boolean().optional() }).optional() }).optional() }).optional(),
});
type Capabilities = z.infer<typeof Capabilities>;
const Initialized = z.object({ protocolVersion: z.number(), agentCapabilities: Capabilities.default({}) });
const ConfigOption = z.object({ id: z.string(), category: z.string().optional(), currentValue: z.string().optional(), options: z.array(z.object({ value: z.string(), name: z.string().optional() })).default([]) });
const Session = z.object({
  sessionId: z.string().optional(),
  configOptions: z.array(ConfigOption).default([]),
  models: z.object({ availableModels: z.array(z.object({ modelId: z.string(), name: z.string().optional() })).default([]), currentModelId: z.string().optional() }).nullish(),
});
type Session = z.infer<typeof Session>;

function server(spec: AcpSpec, at: { found: Found; cwd: string; env: Record<string, string> }): RpcProcess {
  return new RpcProcess({ name: spec.name, file: at.found.path, args: at.found.args ?? spec.args, cwd: at.cwd, env: agentEnv(at.env, [...OTHERS, ...(spec.drop ?? [])]) });
}

async function initialize(acp: RpcProcess): Promise<Capabilities> {
  const params = { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "dispatch", title: "Dispatch", version: "1.0.0" } };
  return (await acp.request({ method: "initialize", params, schema: Initialized })).agentCapabilities;
}

const modelOption = (session: Session) => session.configOptions.find((o) => o.category === "model" || o.id === "model");

/** The session: the turn's, resumed (without its history replayed) or loaded; else, or if the agent no longer has it, a new one. */
async function openSession(acp: RpcProcess, at: { spec: AcpSpec; turn: AgentTurn; capabilities: Capabilities; settings: Record<string, Json> }): Promise<{ id: string; session: Session; fresh: boolean }> {
  const id = at.turn.session;
  const ways = id ? [at.capabilities.sessionCapabilities?.resume ? "session/resume" : "", at.capabilities.loadSession ? "session/load" : ""].filter(Boolean) : [];
  for (const way of ways) {
    const session = await acp.request({ method: way, params: { sessionId: id, ...at.settings }, schema: Session.nullable() }).catch((cause: unknown) => (acp.failure ? Promise.reject(acp.failure) : new Error(messageOf(cause))));
    if (id && !(session instanceof Error)) return { id, session: session ?? Session.parse({}), fresh: false };
  }
  const session = await acp.request({ method: "session/new", params: at.settings, schema: Session });
  if (!session.sessionId) throw new Error(`${at.spec.name} didn't start a conversation.`);
  return { id: session.sessionId, session, fresh: true };
}

/** The request that picks the model, if the session offers it. */
function modelCall(at: { sessionId: string; session: Session; model: string }): { method: string; params: Record<string, Json> } | null {
  const option = modelOption(at.session);
  if (option?.options.some((o) => o.value === at.model)) return { method: "session/set_config_option", params: { sessionId: at.sessionId, configId: option.id, value: at.model } };
  if (at.session.models?.availableModels.some((m) => m.modelId === at.model)) return { method: "session/set_model", params: { sessionId: at.sessionId, modelId: at.model } };
  return null;
}

/** Picks the turn's model: a config option of the session's, or one of its models. */
async function pickModel(acp: RpcProcess, at: { spec: AcpSpec; sessionId: string; session: Session; model: string }): Promise<void> {
  const option = modelOption(at.session);
  const models = at.session.models;
  if (!at.model || option?.currentValue === at.model || models?.currentModelId === at.model) return;
  const call = modelCall(at);
  if (!call && (option ?? models)) throw new Error(`${at.spec.name} doesn't offer the model ${at.model} to this account now: pick another one.`);
  if (call) await acp.request({ ...call, schema: z.unknown() });
}

/**
 * The session's settings: where it works, the app's MCP server (over HTTP where the agent takes that, else through a
 * small program of the app's that carries it over stdio), and its system prompt, where the agent takes one.
 */
function sessionSettings(turn: AgentTurn, capabilities: Capabilities): { settings: Record<string, Json>; inSystemPrompt: boolean } {
  const inSystemPrompt = capabilities._meta?.antigravity?.systemPrompt?.append === true;
  const mcp = turn.mcp;
  const mcpServers: Json[] = !mcp
    ? []
    : capabilities.mcpCapabilities?.http
      ? [{ type: "http", name: mcp.name, url: mcp.url, headers: Object.entries(mcp.headers).map(([name, value]) => ({ name, value })) }]
      : [{ name: mcp.name, ...stdioServer(mcp) }];
  return { inSystemPrompt, settings: { cwd: turn.cwd, mcpServers, _meta: inSystemPrompt ? { antigravity: { systemPrompt: { append: turn.system } } } : null } };
}

function userError(spec: AcpSpec, cause: unknown): Error {
  const message = messageOf(cause);
  if (/authenticat|not logged in|sign in|log in/i.test(message)) return new Error(`${spec.name} isn't signed in. ${spec.signIn} (${message})`);
  if (/quota|resource.?exhausted|rate.?limit|usage limit/i.test(message)) return new Error(`You've hit your plan's ${spec.name} limit: ${message}`);
  return new Error(message.startsWith(spec.name) || message.startsWith("Couldn't") ? message : `${spec.name}: ${message}`);
}

/** Opens the session, picks the model, and sends the prompt: its answer ends the turn. */
async function converse(acp: RpcProcess, at: { spec: AcpSpec; turn: AgentTurn; acpTurn: AcpTurn }): Promise<void> {
  const { spec, turn, acpTurn } = at;
  const capabilities = await initialize(acp);
  const { settings, inSystemPrompt } = sessionSettings(turn, capabilities);
  const { id, session, fresh } = await openSession(acp, { spec, turn, capabilities, settings });
  acpTurn.sessionId = id;
  if (!turn.ephemeral) turn.emit({ type: "session", id });
  await pickModel(acp, { spec, sessionId: id, session, model: turn.model });
  // Where its system prompt can't take it, the app's goes before the conversation's first message.
  const preface = fresh && !inSystemPrompt && turn.system ? [{ type: "text", text: `<system-instructions>\n${turn.system}\n</system-instructions>` }] : [];
  acpTurn.live = true;
  await acp.request({ method: "session/prompt", params: { sessionId: id, prompt: [...preface, { type: "text", text: turn.prompt }] }, schema: z.unknown() });
}

async function runTurn(spec: AcpSpec, found: Found, turn: AgentTurn): Promise<void> {
  turn.signal.throwIfAborted();
  const acp = server(spec, { found, cwd: turn.cwd, env: turn.env });
  const acpTurn = new AcpTurn(turn);
  acp.onNotification = (said) => {
    acpTurn.updated(said);
  };
  acp.onRequest = (said) => acpTurn.permission(said);
  // Cancelled, the agent ends the turn; if it doesn't soon, or it hasn't started, it's stopped.
  const onAbort = () => {
    if (acpTurn.sessionId && acpTurn.live) acp.notify({ method: "session/cancel", params: { sessionId: acpTurn.sessionId } });
    setTimeout(() => void acp.stop(), acpTurn.live ? CANCEL_MS : 0).unref();
  };
  turn.signal.addEventListener("abort", onAbort, { once: true });
  try {
    await converse(acp, { spec, turn, acpTurn });
    acpTurn.endAll(turn.signal.aborted ? "Stopped." : "Done.");
  } catch (error) {
    acpTurn.endAll(turn.signal.aborted ? "Stopped." : "Failed.");
    if (!turn.signal.aborted) throw userError(spec, error);
  } finally {
    turn.signal.removeEventListener("abort", onAbort);
    await acp.stop();
  }
}

/**
 * What a new session offers the account: its models, its default first. Throws when the program isn't this agent's ACP
 * server, or the account isn't signed in.
 */
async function probe(spec: AcpSpec, found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dispatch-${spec.id}-`));
  const acp = server(spec, { found, cwd: dir, env });
  try {
    const session = await within(initialize(acp).then(() => acp.request({ method: "session/new", params: { cwd: dir, mcpServers: [] }, schema: Session })), ASK_MS);
    const option = modelOption(session);
    const models = option ? option.options.map((o) => ({ id: o.value, label: o.name ?? o.value })) : (session.models?.availableModels ?? []).map((m) => ({ id: m.modelId, label: m.name ?? m.modelId }));
    const current = option?.currentValue ?? session.models?.currentModelId;
    // One with no models of its own to pick runs its default.
    return models.length ? models.sort((a, b) => Number(b.id === current) - Number(a.id === current)) : [{ id: "", label: "Default" }];
  } finally {
    await acp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Where its program might be: on PATH, where installers put programs, and the spec's own places. */
function candidates(spec: AcpSpec, env: Record<string, string>): string[] {
  const home = os.homedir();
  const dirs = [...(env.PATH ?? "").split(path.delimiter).filter(Boolean), path.join(home, ".local/bin"), path.join(home, ".npm-global/bin"), path.join(home, ".bun/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return [...spec.programs.flatMap((name) => dirs.map((dir) => path.join(dir, name))), ...(spec.places?.(home) ?? [])];
}

/** An ACP agent: found where its program is installed and a session can be started with the user's login. */
export function acpAgent(spec: AcpSpec): Agent {
  const probed = new Map<string, Promise<AgentModel[]>>();
  return {
    id: spec.id,
    name: spec.name,
    signIn: spec.signIn,
    async find(env) {
      for (const file of [...new Set(candidates(spec, env))].filter((f) => findProgram([f]))) {
        const found: Found = { path: file, how: spec.how };
        const models = probe(spec, found, env);
        // A program of the same name that isn't the agent, or one signed out: the next place, else not here.
        if (await models.then(() => true, () => false)) {
          probed.set(file, models);
          return found;
        }
      }
      return null;
    },
    async models(found, env) {
      const kept = probed.get(found.path);
      probed.delete(found.path);
      return (kept ?? probe(spec, found, env)).catch(() => [{ id: "", label: "Default" }]);
    },
    run: (found, turn) => runTurn(spec, found, turn),
  };
}

const conductor = (home: string, agent: string, file: string) => newestFirst(path.join(home, "Library/Application Support/com.conductor.app/agent-binaries", agent)).map((dir) => path.join(dir, file));
const installed = (name: string) => `Install ${name}, sign in to it in a terminal, then connect it again.`;

/** Every agent in the ACP registry (and Conductor's and Paradev's) that runs from a program the user installs. */
export const ACP_AGENTS: AcpSpec[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    programs: ["agy", "antigravity"],
    // A worker process per session, which HTTP MCP servers need.
    args: ["acp", "--process-per-session"],
    places: (home) => newestFirst(path.join(home, "Library/Application Support/com.conductor.app/agent-binaries/acp-providers/antigravity")).map((dir) => path.join(dir, `${process.platform}-${process.arch}`, "antigravity")),
    how: "Google account",
    signIn: "Run `agy` in a terminal and sign in with your Google account, then connect it again.",
    drop: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_"],
  },
  { id: "gemini-cli", name: "Gemini CLI", programs: ["gemini"], args: ["--acp"], how: "Gemini CLI's sign-in", signIn: "Run `gemini` in a terminal and sign in with Google, then connect it again." },
  { id: "copilot-cli", name: "GitHub Copilot", programs: ["copilot"], args: ["--acp"], how: "GitHub Copilot plan", signIn: "Run `copilot` in a terminal and sign in with GitHub (`/login`), then connect it again." },
  { id: "cursor-agent", name: "Cursor", programs: ["cursor-agent"], args: ["acp"], how: "Cursor plan", signIn: "Run `cursor-agent login` in a terminal, then connect it again." },
  { id: "opencode-cli", name: "OpenCode", programs: ["opencode"], args: ["acp"], places: (home) => conductor(home, "opencode", "opencode"), how: "OpenCode's providers", signIn: "Run `opencode auth login` in a terminal, then connect it again." },
  { id: "muse-code", name: "Muse Code", programs: ["muse"], args: ["acp"], places: (home) => conductor(home, "muse", "muse"), how: "Meta account", signIn: "Run `muse` in a terminal and sign in with Meta, then connect it again." },
  { id: "droid", name: "Factory Droid", programs: ["droid"], args: ["exec", "--output-format", "acp-daemon"], how: "Factory account", signIn: "Run `droid` in a terminal and sign in, then connect it again." },
  { id: "amp-cli", name: "Amp", programs: ["amp-acp"], args: [], how: "Amp account", signIn: `${installed("Amp's ACP server (amp-acp)")}` },
  { id: "qwen-code", name: "Qwen Code", programs: ["qwen"], args: ["--acp"], how: "Qwen Code's sign-in", signIn: "Run `qwen` in a terminal and sign in, then connect it again." },
  { id: "kimi-cli", name: "Kimi Code", programs: ["kimi"], args: ["acp"], how: "Kimi account", signIn: "Run `kimi` in a terminal and sign in, then connect it again." },
  { id: "kiro-cli", name: "Kiro", programs: ["kiro-cli"], args: ["acp"], how: "Kiro account", signIn: "Run `kiro-cli login` in a terminal, then connect it again." },
  { id: "goose", name: "goose", programs: ["goose"], args: ["acp"], how: "goose's providers", signIn: "Run `goose configure` in a terminal, then connect it again." },
  { id: "cline", name: "Cline", programs: ["cline"], args: ["--acp"], how: "Cline account", signIn: "Run `cline auth` in a terminal, then connect it again." },
  { id: "mistral-vibe", name: "Mistral Vibe", programs: ["vibe-acp"], args: [], how: "Mistral account", signIn: "Run `vibe` in a terminal and sign in, then connect it again." },
  { id: "grok-cli", name: "Grok Build", programs: ["grok"], args: ["agent", "stdio"], how: "xAI account", signIn: "Run `grok` in a terminal and sign in, then connect it again." },
  { id: "devin", name: "Devin", programs: ["devin"], args: ["acp"], how: "Devin account", signIn: "Run `devin` in a terminal and sign in, then connect it again." },
  { id: "pi-cli", name: "Pi", programs: ["pi-acp"], args: [], how: "Pi's providers", signIn: installed("Pi and its ACP server (pi-acp)") },
  { id: "auggie", name: "Auggie", programs: ["auggie"], args: ["--acp"], how: "Augment account", signIn: "Run `auggie login` in a terminal, then connect it again." },
  { id: "junie", name: "Junie", programs: ["junie"], args: ["--acp=true"], how: "JetBrains account", signIn: "Run `junie` in a terminal and sign in, then connect it again." },
  { id: "qoder-cli", name: "Qoder", programs: ["qodercli"], args: ["--acp"], how: "Qoder account", signIn: "Run `qodercli` in a terminal and sign in, then connect it again." },
  { id: "kilo-cli", name: "Kilo", programs: ["kilocode", "kilo"], args: ["acp"], how: "Kilo account", signIn: "Run `kilocode` in a terminal and sign in, then connect it again." },
  { id: "codebuddy", name: "CodeBuddy", programs: ["codebuddy"], args: ["--acp"], how: "CodeBuddy account", signIn: "Run `codebuddy` in a terminal and sign in, then connect it again." },
  { id: "gitlab-duo", name: "GitLab Duo", programs: ["duo"], args: ["acp"], how: "GitLab account", signIn: "Run `duo` in a terminal and sign in, then connect it again." },
  { id: "cortex-code", name: "Cortex Code", programs: ["cortex"], args: ["acp", "serve"], how: "Snowflake account", signIn: "Run `cortex` in a terminal and sign in, then connect it again." },
  { id: "poolside-cli", name: "Poolside", programs: ["pool"], args: ["acp"], how: "Poolside account", signIn: "Run `pool` in a terminal and sign in, then connect it again." },
  { id: "stakpak", name: "Stakpak", programs: ["stakpak"], args: ["acp"], how: "Stakpak account", signIn: "Run `stakpak` in a terminal and sign in, then connect it again." },
  { id: "vtcode", name: "VT Code", programs: ["vtcode"], args: ["acp"], how: "VT Code's providers", signIn: "Run `vtcode` in a terminal and set it up, then connect it again." },
  { id: "hermes", name: "Hermes", programs: ["hermes"], args: ["acp"], how: "Hermes account", signIn: "Run `hermes` in a terminal and sign in, then connect it again." },
  { id: "openhands", name: "OpenHands", programs: ["openhands"], args: ["acp"], how: "OpenHands' providers", signIn: "Run `openhands` in a terminal and set it up, then connect it again." },
];
