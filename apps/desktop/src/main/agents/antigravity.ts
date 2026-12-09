import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { messageOf } from "../../shared/model";
import { exec, ExecError } from "../children";
import { AcpTurn } from "./acp-turn";
import { findProgram, newestFirst, RpcProcess, within, type Json } from "./rpc";
import { agentEnv, type Agent, type AgentModel, type AgentTurn, type Found } from "./types";

/**
 * Antigravity on the user's Google account: its CLI's Agent Client Protocol server (`agy acp`), one
 * per turn, in the chat's worktree. Dispatch's instructions go in its system prompt (on every start
 * and resume: it doesn't keep them), its tools are an MCP server of the session's, and each ask
 * before a change goes to the user.
 */

/** What would sign it in some other way than the user's login, and other agents' variables. */
const DROP = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_", "CLAUDE", "ANTHROPIC_"];
/** A worker process per session, which HTTP MCP servers need. */
const ARGS = ["acp", "--process-per-session"];
const HOW = "Google account";
const FALLBACK: AgentModel[] = [
  { id: "gemini-4-neon", label: "Gemini 4 Neon" },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
];
const ASK_MS = 30_000;
const CANCEL_MS = 3000;

const Capabilities = z.object({
  loadSession: z.boolean().optional(),
  mcpCapabilities: z.object({ http: z.boolean().optional() }).optional(),
  sessionCapabilities: z.object({ resume: z.unknown().optional() }).optional(),
  _meta: z.object({ antigravity: z.object({ systemPrompt: z.object({ append: z.boolean().optional() }).optional() }).optional() }).optional(),
});
type Capabilities = z.infer<typeof Capabilities>;
const Initialized = z.object({ agentCapabilities: Capabilities.default({}) });
const ConfigOption = z.object({ id: z.string(), category: z.string().optional(), currentValue: z.string().optional(), options: z.array(z.object({ value: z.string(), name: z.string().optional() })).default([]) });
const Session = z.object({
  sessionId: z.string().optional(),
  configOptions: z.array(ConfigOption).default([]),
  models: z.object({ availableModels: z.array(z.object({ modelId: z.string(), name: z.string().optional() })).default([]), currentModelId: z.string().optional() }).optional(),
});
type Session = z.infer<typeof Session>;

function server(at: { file: string; cwd: string; env: Record<string, string> }): RpcProcess {
  return new RpcProcess({ name: "Antigravity", file: at.file, args: ARGS, cwd: at.cwd, env: agentEnv(at.env, DROP) });
}

async function initialize(acp: RpcProcess): Promise<Capabilities> {
  const params = { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } };
  return (await acp.request({ method: "initialize", params, schema: Initialized })).agentCapabilities;
}

const modelOption = (session: Session) => session.configOptions.find((o) => o.category === "model" || o.id === "model");

/** The session: the turn's, resumed (without its history replayed) or loaded; else, or if Antigravity no longer has it, a new one. */
async function openSession(acp: RpcProcess, at: { turn: AgentTurn; capabilities: Capabilities; settings: Record<string, Json> }): Promise<{ id: string; session: Session; fresh: boolean }> {
  const id = at.turn.session;
  const ways = id ? [at.capabilities.sessionCapabilities?.resume ? "session/resume" : "", at.capabilities.loadSession ? "session/load" : ""].filter(Boolean) : [];
  for (const way of ways) {
    const session = await acp.request({ method: way, params: { sessionId: id, ...at.settings }, schema: Session.nullable() }).catch((cause: unknown) => (acp.failure ? Promise.reject(acp.failure) : new Error(messageOf(cause))));
    if (id && !(session instanceof Error)) return { id, session: session ?? Session.parse({}), fresh: false };
  }
  const session = await acp.request({ method: "session/new", params: at.settings, schema: Session });
  if (!session.sessionId) throw new Error("Antigravity didn't start a conversation.");
  return { id: session.sessionId, session, fresh: true };
}

/** Picks the turn's model: a config option of the session's, or one of its models. */
async function pickModel(acp: RpcProcess, at: { sessionId: string; session: Session; model: string }): Promise<void> {
  const option = modelOption(at.session);
  const models = at.session.models;
  if (!at.model || option?.currentValue === at.model || models?.currentModelId === at.model) return;
  const call = modelCall(at);
  if (!call && (option ?? models)) throw new Error(`Antigravity doesn't offer the model ${at.model} to this account now: pick another one.`);
  if (call) await acp.request({ ...call, schema: z.unknown() });
}

/** The request that picks the model, if the session offers it. */
function modelCall(at: { sessionId: string; session: Session; model: string }): { method: string; params: Record<string, Json> } | null {
  const option = modelOption(at.session);
  if (option?.options.some((o) => o.value === at.model)) return { method: "session/set_config_option", params: { sessionId: at.sessionId, configId: option.id, value: at.model } };
  if (at.session.models?.availableModels.some((m) => m.modelId === at.model)) return { method: "session/set_model", params: { sessionId: at.sessionId, modelId: at.model } };
  return null;
}

/** The session's settings: where it works, Dispatch's MCP server (where it takes one over HTTP), and its instructions in its system prompt (where it takes them). */
function sessionSettings(turn: AgentTurn, capabilities: Capabilities): { settings: Record<string, Json>; systemPrompt: boolean } {
  const systemPrompt = capabilities._meta?.antigravity?.systemPrompt?.append === true && Boolean(turn.instructions);
  const mcp = capabilities.mcpCapabilities?.http && turn.kind === "chat" ? turn.mcp : null;
  const mcpServers = mcp ? [{ type: "http", name: mcp.name, url: mcp.url, headers: Object.entries(mcp.headers).map(([name, value]) => ({ name, value })) }] : [];
  return { systemPrompt, settings: { cwd: turn.cwd, mcpServers, _meta: systemPrompt ? { antigravity: { systemPrompt: { append: turn.instructions } } } : null } };
}

function userError(cause: unknown): Error {
  const message = messageOf(cause);
  if (/authentication required|not logged in|please sign in/i.test(message)) return new Error(`Antigravity isn't signed in: run \`agy\` in a terminal and sign in with your Google account. (${message})`);
  if (/quota|resource.?exhausted|rate.?limit/i.test(message)) return new Error(`You've hit your Google plan's Antigravity limit: ${message}`);
  return new Error(message.startsWith("Antigravity") || message.startsWith("Couldn't") ? message : `Antigravity: ${message}`);
}

/** Opens the session, picks the model, and sends the prompt: its answer ends the turn. */
async function converse(acp: RpcProcess, at: { turn: AgentTurn; acpTurn: AcpTurn }): Promise<void> {
  const { turn, acpTurn } = at;
  const capabilities = await initialize(acp);
  const { settings, systemPrompt } = sessionSettings(turn, capabilities);
  const { id, session, fresh } = await openSession(acp, { turn, capabilities, settings });
  acpTurn.sessionId = id;
  turn.emit({ type: "session", id });
  await pickModel(acp, { sessionId: id, session, model: turn.model });
  // Where its system prompt can't take them, the instructions go before the conversation's first message.
  const preface = fresh && !systemPrompt && turn.instructions ? [{ type: "text", text: `<dispatch-instructions>\n${turn.instructions}\n</dispatch-instructions>` }] : [];
  acpTurn.live = true;
  await acp.request({ method: "session/prompt", params: { sessionId: id, prompt: [...preface, { type: "text", text: turn.prompt }] }, schema: z.unknown() });
}

async function runTurn(found: Found, turn: AgentTurn): Promise<void> {
  turn.signal.throwIfAborted();
  const acp = server({ file: found.path, cwd: turn.cwd, env: turn.env });
  const acpTurn = new AcpTurn(turn);
  acp.onNotification = (said) => {
    acpTurn.updated(said);
  };
  acp.onRequest = (said) => acpTurn.permission(said);
  // Cancelled, Antigravity ends the turn; if it doesn't soon, or it hasn't started, it's stopped.
  const onAbort = () => {
    if (acpTurn.sessionId && acpTurn.live) acp.notify({ method: "session/cancel", params: { sessionId: acpTurn.sessionId } });
    setTimeout(() => void acp.stop(), acpTurn.live ? CANCEL_MS : 0).unref();
  };
  turn.signal.addEventListener("abort", onAbort, { once: true });
  try {
    await converse(acp, { turn, acpTurn });
    acpTurn.endAll(turn.signal.aborted ? "Stopped." : "Done.");
  } catch (error) {
    acpTurn.endAll(turn.signal.aborted ? "Stopped." : "Failed.");
    if (!turn.signal.aborted) throw userError(error);
  } finally {
    turn.signal.removeEventListener("abort", onAbort);
    await acp.stop();
  }
}

/** Its models, as a new session offers them to the signed-in account, its default first. */
async function listModels(found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dispatch-antigravity-"));
  const acp = server({ file: found.path, cwd: dir, env });
  try {
    const session = await within(initialize(acp).then(() => acp.request({ method: "session/new", params: { cwd: dir, mcpServers: [] }, schema: Session })), ASK_MS);
    const option = modelOption(session);
    const models = option ? option.options.map((o) => ({ id: o.value, label: o.name ?? o.value })) : (session.models?.availableModels ?? []).map((m) => ({ id: m.modelId, label: m.name ?? m.modelId }));
    const current = option?.currentValue ?? session.models?.currentModelId;
    return models.length ? models.sort((a, b) => Number(b.id === current) - Number(a.id === current)) : FALLBACK;
  } catch {
    return FALLBACK;
  } finally {
    await acp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Where its CLI might be: on PATH (`agy`, `antigravity`), where installers put it, and Conductor's copies, newest first. */
function candidates(env: Record<string, string>): string[] {
  const home = os.homedir();
  const dirs = [...(env.PATH ?? "").split(path.delimiter).filter(Boolean), path.join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const conductor = newestFirst(path.join(home, "Library/Application Support/com.conductor.app/agent-binaries/acp-providers/antigravity"));
  return [...["agy", "antigravity"].flatMap((name) => dirs.map((dir) => path.join(dir, name))), ...conductor.map((dir) => path.join(dir, `${process.platform}-${process.arch}`, "antigravity"))];
}

/** All a failed command said. */
const printed = (cause: unknown) => (cause instanceof ExecError ? `${cause.ran.stdout}${cause.ran.stderr}` : messageOf(cause));

/** Whether `file` is Antigravity's CLI, with an ACP server (not an editor's launcher of the same name). */
async function speaksAcp(file: string, env: Record<string, string>): Promise<boolean> {
  const said = await exec({ file, args: ["acp", "--help"], env, timeout: ASK_MS }).then((done) => `${done.stdout}${done.stderr}`, printed);
  return /Agent Client Protocol/i.test(said);
}

export const antigravity: Agent = {
  id: "antigravity",
  name: "Antigravity",
  async find(env) {
    const clean = agentEnv(env, DROP);
    for (const file of candidates(env).filter((f) => findProgram([f]))) {
      if (!(await speaksAcp(file, clean))) continue;
      // Signed out, listing the account's models fails ("Please sign in to view available models"); any other failure (offline?) its turns will say.
      const signedOut = await exec({ file, args: ["models"], env: clean, timeout: ASK_MS }).then(() => false, (cause: unknown) => /sign in|log in|logged in|authenticat/i.test(printed(cause)));
      return signedOut ? null : { path: file, how: HOW };
    }
    return null;
  },
  models: listModels,
  run: runTurn,
};
