import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { exec } from "../children";
import { CodexTurn } from "./codex-turn";
import { findProgram, newestFirst, RpcProcess, within, type Json } from "./rpc";
import { agentEnv, messageOf, type Agent, type AgentModel, type AgentTurn, type Found, type McpServer } from "./types";

/**
 * Codex on the user's ChatGPT plan: OpenAI's own `codex app-server`, one per turn, in the chat's worktree. Its base
 * instructions are the app's system prompt and its own tools (its shell, its edits, its web search and images) are turned
 * off: it works with the app's tools, an MCP server of its thread's, as a reply from an API key's model does. Anything of
 * its own left that would change the machine asks the user first.
 */

/** What would sign Codex in some other way than the user's login, and other agents' variables. */
const DROP = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_", "CLAUDE", "ANTHROPIC_"];
/** Where the app-server reads Dispatch's MCP token from (in no config; Codex's commands don't inherit *TOKEN* variables). */
const TOKEN_VAR = "DISPATCH_MCP_TOKEN";
const FALLBACK: AgentModel[] = [
  { id: "gpt-6.2-sol", label: "GPT-6.2-Sol" },
  { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" },
];
const ARGS = ["app-server"];
const ASK_MS = 20_000;
const INTERRUPT_MS = 1500;
const DAY_SECONDS = 86_400;
const MODELS_LISTED = 100;

const Started = z.object({ thread: z.object({ id: z.string() }) });
const Begun = z.object({ turn: z.object({ id: z.string() }) });
const Account = z.object({ account: z.unknown().optional(), requiresOpenaiAuth: z.boolean() });
const Models = z.object({
  data: z.array(
    z.object({
      model: z.string(),
      displayName: z.string(),
      hidden: z.boolean(),
      isDefault: z.boolean(),
      defaultReasoningEffort: z.string().nullish(),
      supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })).default([]),
    }),
  ),
});
/** Its own tools, off: what's left is the app's (its MCP server's). */
const OWN_TOOLS_OFF: Record<string, Json> = Object.fromEntries([
  ...[
    "shell_tool",
    "unified_exec",
    "code_mode_host",
    "view_image",
    "image_generation",
    "computer_use",
    "browser_use",
    "browser_use_external",
    "in_app_browser",
    "apps",
    "plugins",
    "goals",
    "multi_agent",
    "sleep_tool",
    "tool_suggest",
    "hooks",
  ].map((feature) => [`features.${feature}`, false]),
  ["include_apply_patch_tool", false],
  ["web_search", "disabled"],
]);

function codexEnv(env: Record<string, string>, extra: Record<string, string> = {}): Record<string, string> {
  return { ...agentEnv(env, DROP), ...(env.CODEX_HOME ? { CODEX_HOME: env.CODEX_HOME } : {}), ...extra };
}

/** The MCP servers in the user's Codex config, each turned off (the app's own plugins come through its MCP server). */
function ownServersOff(env: Record<string, string>): Record<string, Json> {
  const home = env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const config = (() => {
    try {
      return fs.readFileSync(path.join(home, "config.toml"), "utf8");
    } catch {
      return "";
    }
  })();
  const names = new Set([...config.matchAll(/^\[mcp_servers\.("[^"]+"|[^\].]+)\]/gm)].map((m) => m[1]));
  return Object.fromEntries([...names].map((name) => [`mcp_servers.${name}.enabled`, false]));
}

/** Dispatch's MCP server as a thread's config, its token in TOKEN_VAR; its tools allowed without asking. */
function mcpConfig(mcp: McpServer | null): { config: Record<string, Json>; env: Record<string, string> } {
  if (!mcp) return { config: {}, env: {} };
  const token = /^Bearer\s+(.+)$/i.exec(mcp.headers.Authorization ?? "")?.[1];
  const server = { url: mcp.url, default_tools_approval_mode: "approve", tool_timeout_sec: DAY_SECONDS };
  return { config: { [`mcp_servers.${mcp.name}`]: token ? { ...server, bearer_token_env_var: TOKEN_VAR } : server }, env: token ? { [TOKEN_VAR]: token } : {} };
}

function server(at: { file: string; cwd: string; env: Record<string, string> }): RpcProcess {
  return new RpcProcess({ name: "Codex", file: at.file, args: ARGS, cwd: at.cwd, env: at.env });
}

async function initialize(codex: RpcProcess): Promise<void> {
  // Experimental: for its base instructions (the app's system prompt in place of its own).
  await codex.request({ method: "initialize", params: { clientInfo: { name: "dispatch", title: "Dispatch", version: "1.0.0" }, capabilities: { experimentalApi: true, requestAttestation: false } }, schema: z.unknown() });
  codex.notify({ method: "initialized", params: {} });
}

/** The thread it goes on with: the session's, or (none, or one Codex doesn't have) a new one. */
async function thread(codex: RpcProcess, turn: AgentTurn & { settings: Record<string, Json> }): Promise<string> {
  if (turn.session) {
    try {
      return (await codex.request({ method: "thread/resume", params: { threadId: turn.session, ...turn.settings }, schema: Started })).thread.id;
    } catch (error) {
      if (codex.failure || turn.signal.aborted || !/no rollout found|invalid session id|not found/i.test(messageOf(error))) throw error;
    }
  }
  return (await codex.request({ method: "thread/start", params: turn.settings, schema: Started })).thread.id;
}

/** A failed turn's error, for the user. */
function codexError(cause: unknown): Error {
  const message = messageOf(cause);
  if (/not (logged|signed) in|unauthorized/i.test(message) && !message.startsWith("Codex isn't")) return new Error(`Codex isn't signed in: run \`codex login\`. (${message})`);
  return new Error(message.startsWith("Codex") || message.startsWith("Couldn't") ? message : `Codex: ${message}`);
}

/** Starts the turn on the thread, and waits for it to end. */
async function converse(codex: RpcProcess, at: { turn: AgentTurn; codexTurn: CodexTurn; settings: Record<string, Json> }): Promise<void> {
  const { turn, codexTurn } = at;
  await initialize(codex);
  // Signed out, Codex would retry for a while before failing: it's told at once.
  codex.request({ method: "account/read", params: {}, schema: Account }).then((answer) => {
    if (!answer.account && answer.requiresOpenaiAuth) codexTurn.fail(new Error("Codex isn't signed in: run `codex login`."));
  }, () => undefined);
  codexTurn.threadId = await thread(codex, { ...turn, settings: at.settings });
  turn.emit({ type: "session", id: codexTurn.threadId });
  const input = [{ type: "text", text: turn.prompt, text_elements: [] }];
  const begun = await codex.request({ method: "turn/start", params: { threadId: codexTurn.threadId, input, model: turn.model || null, effort: turn.effort, summary: "detailed" }, schema: Begun });
  codexTurn.turnId = begun.turn.id;
  await codexTurn.done;
}

async function runTurn(found: Found, turn: AgentTurn): Promise<void> {
  turn.signal.throwIfAborted();
  const mcp = mcpConfig(turn.mcp);
  const codex = server({ file: found.path, cwd: turn.cwd, env: codexEnv(turn.env, mcp.env) });
  const codexTurn = new CodexTurn(turn);
  codex.onNotification = (said) => {
    codexTurn.notified(said);
  };
  codex.onRequest = (said) => codexTurn.requested(said);
  void codex.exited.then(() => codexTurn.fail(codex.failure ?? new Error("Codex stopped unexpectedly.")));
  // Interrupted, Codex ends its turn; if it doesn't soon, or none's started, it's stopped.
  const onAbort = () => {
    const { threadId, turnId } = codexTurn;
    if (threadId && turnId) codex.request({ method: "turn/interrupt", params: { threadId, turnId }, schema: z.unknown() }).catch(() => undefined);
    setTimeout(() => void codex.stop(), turnId ? INTERRUPT_MS : 0);
  };
  turn.signal.addEventListener("abort", onAbort, { once: true });
  const settings: Record<string, Json> = {
    cwd: turn.cwd,
    model: turn.model || null,
    approvalPolicy: "untrusted",
    sandbox: "workspace-write",
    config: { ...OWN_TOOLS_OFF, ...ownServersOff(turn.env), ...mcp.config },
    baseInstructions: turn.system,
    developerInstructions: null,
    ephemeral: turn.ephemeral,
  };
  try {
    await converse(codex, { turn, codexTurn, settings });
  } catch (error) {
    if (!turn.signal.aborted) throw codexError(error);
  } finally {
    turn.signal.removeEventListener("abort", onAbort);
    await codex.stop();
  }
}

async function listModels(found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const codex = server({ file: found.path, cwd: os.homedir(), env: codexEnv(env) });
  try {
    const listed = await within(
      initialize(codex).then(() => codex.request({ method: "model/list", params: { limit: MODELS_LISTED }, schema: Models })),
      ASK_MS,
    );
    const models = listed.data.filter((m) => !m.hidden).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    const option = (m: (typeof models)[number]): AgentModel => {
      const efforts = m.supportedReasoningEfforts.map((e) => e.reasoningEffort);
      return { id: m.model, label: m.displayName || m.model, ...(efforts.length > 0 && { efforts, defaultEffort: m.defaultReasoningEffort ?? efforts[0] }) };
    };
    const unique = [...new Map(models.map((m) => [m.model, option(m)])).values()];
    return unique.length ? unique : FALLBACK;
  } catch {
    return FALLBACK;
  } finally {
    await codex.stop();
  }
}

/** Where `codex` might be: on PATH, in Codex's or ChatGPT's app, where installers put it, and Conductor's copies, newest first. */
function candidates(env: Record<string, string>): string[] {
  const home = os.homedir();
  const onPath = (env.PATH ?? "").split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, "codex"));
  const apps = ["Codex", "ChatGPT"].map((app) => `/Applications/${app}.app/Contents/Resources/codex-cli/bin/codex`);
  const conductor = newestFirst(path.join(home, "Library/Application Support/com.conductor.app/agent-binaries/codex")).map((dir) => path.join(dir, "codex"));
  return [...onPath, ...apps, path.join(home, ".local/bin/codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex", ...conductor];
}

export const codex: Agent = {
  id: "codex",
  name: "Codex",
  signIn: "Run `codex login` in a terminal (it signs in with your ChatGPT plan), or sign in to the ChatGPT app, then connect it again.",
  async find(env) {
    const file = findProgram(candidates(env));
    if (!file) return null;
    // "Logged in using ChatGPT", or "... using an API key"; signed out, it fails.
    const status = await exec(file, ["login", "status"], { env: codexEnv(env), timeout: ASK_MS }).then((done) => `${done.stdout}\n${done.stderr}`, () => null);
    if (status === null || /not logged in/i.test(status)) return null;
    return { path: file, how: /api key/i.test(status) ? "Codex with an OpenAI API key" : "ChatGPT plan" };
  },
  models: listModels,
  run: runTurn,
};
