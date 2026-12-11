import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { CanUseTool, Options, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { exec } from "../children";
import { findProgram, within } from "./rpc";
import { asText, parseAs } from "../json";
import { agentEnv, messageOf, type Agent, type AgentModel, type AgentTurn, type Found } from "./types";

/**
 * Claude Code on the user's Claude plan: their own login, run through Anthropic's Agent SDK. Its own tools are turned off
 * and its system prompt is the app's: it works with the app's tools, over MCP, as a reply from an API key's model does.
 */

/** What keeps Claude Code from signing in as itself: API keys, and a host Claude Code session's variables. */
const DROP = ["ANTHROPIC_", "CLAUDE"];
const FALLBACK: AgentModel[] = [
  { id: "default", label: "Default" },
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
];
const ASK_MS = 20_000;
const DAY_MS = 86_400_000;
const STDERR_KEPT = 50;
const STDERR_SHOWN = 3;
const Status = z.object({ loggedIn: z.boolean(), authMethod: z.string().optional(), subscriptionType: z.string().optional() });
const Listed = z.array(
  z.object({
    value: z.string(),
    displayName: z.string(),
    resolvedModel: z.string().optional(),
    supportsEffort: z.boolean().optional(),
    supportedEffortLevels: z.array(z.string()).optional(),
  }),
);
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];

/** Every model it offers, in its own picker's order, the default named for the model it is now: "Default (Opus 5.5)". */
function labels(listed: z.infer<typeof Listed>): AgentModel[] {
  const named = (m: z.infer<typeof Listed>[number]) => listed.find((o) => o.value !== m.value && o.resolvedModel === m.resolvedModel)?.displayName;
  return listed.map((m) => {
    const efforts = m.supportsEffort ? (m.supportedEffortLevels ?? []).filter((e) => (EFFORTS as readonly string[]).includes(e)) : [];
    return {
      id: m.value,
      label: m.value === "default" ? `Default (${named(m) ?? "recommended"})` : m.displayName || m.value,
      ...(efforts.length > 0 && { efforts, defaultEffort: efforts.includes("high") ? "high" : efforts[0] }),
    };
  });
}

/** The Claude Code the Agent SDK comes with: new enough for it, and signed in as the user's is. Packaged, it's unpacked beside the app's archive. */
function bundledClaude(): string | null {
  try {
    const pkg = createRequire(require.resolve("@anthropic-ai/claude-agent-sdk")).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`);
    return path.join(path.dirname(pkg), "claude").replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
  } catch {
    return null;
  }
}

function candidates(env: Record<string, string>): string[] {
  const home = os.homedir();
  const onPath = (env.PATH ?? "").split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, "claude"));
  return [bundledClaude() ?? "", ...onPath, path.join(home, ".local/bin/claude"), path.join(home, ".claude/local/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].filter(Boolean);
}

/** mcp__server__tool → its server and tool. */
function splitName(name: string): { name: string; server: string | null } {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  return { name: match?.[2] ?? name, server: match?.[1] ?? null };
}

/** A tool result's content as text, its images left out. */
function resultText(content: unknown): string {
  const blocks = z.array(z.object({ type: z.string(), text: z.string().optional() })).safeParse(content);
  return blocks.success ? blocks.data.map((b) => (b.type === "image" ? "[image]" : (b.text ?? ""))).join("\n") : asText(content);
}

/** The app's tools ask the user themselves, as they do for any model; anything else of Claude Code's is refused (none should be there). */
function permissions(turn: AgentTurn): CanUseTool {
  return async (...[tool, input]: Parameters<CanUseTool>) => {
    const ours = turn.mcp !== null && splitName(tool).server === turn.mcp.name;
    return ours ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "Use this app's tools (the dispatch MCP server's)." };
  };
}

function options(found: Found, turn: AgentTurn & { stderr: string[]; abort: AbortController }): Options {
  const effort = (EFFORTS as readonly string[]).includes(turn.effort ?? "") ? (turn.effort as Effort) : undefined;
  return {
    cwd: turn.cwd,
    pathToClaudeCodeExecutable: found.path,
    env: agentEnv(turn.env, DROP),
    ...(turn.model === "default" || !turn.model ? {} : { model: turn.model }),
    ...(effort && { effort }),
    ...(turn.session ? { resume: turn.session } : {}),
    // The app's system prompt and tools in place of Claude Code's; none of the user's Claude Code settings (their hooks,
    // permissions or CLAUDE.md: the app's prompt has the worktree's instructions already).
    systemPrompt: turn.system,
    tools: [],
    settingSources: [],
    ...(turn.mcp ? { mcpServers: { [turn.mcp.name]: { type: "http", url: turn.mcp.url, headers: turn.mcp.headers, timeout: DAY_MS } }, strictMcpConfig: true } : {}),
    ...(turn.ephemeral ? { persistSession: false } : {}),
    // A Claude Code older than the SDK's own can't take MCP servers over its input.
    ...(turn.mcp && found.path !== bundledClaude() ? { mcpServersDelivery: "argv" } : {}),
    permissionMode: "default",
    canUseTool: permissions(turn),
    includePartialMessages: true,
    abortController: turn.abort,
    stderr: (data: string) => {
      turn.stderr.push(data);
      if (turn.stderr.length > STDERR_KEPT) turn.stderr.shift();
    },
  };
}

/** A turn's messages, into events: its words as they stream, its tool calls (not its subagents'), how it ended. */
class ClaudeTurn {
  private messageId = "";
  private readonly streamed = new Set<string>();
  /** Tool calls of a subagent (Task), which show only as the Task call. */
  private readonly inner = new Set<string>();
  failure: string | null = null;
  private finish: () => void = () => undefined;
  /** Settles with the turn's result. */
  readonly finished = new Promise<void>((resolve) => (this.finish = resolve));

  constructor(private readonly turn: AgentTurn) {}

  end(): void {
    this.finish();
  }

  handle(message: SDKMessage): void {
    if (message.type === "system") this.turn.emit({ type: "session", id: message.session_id });
    if (message.type === "stream_event" && !message.parent_tool_use_id) this.streamEvent(message.event);
    if (message.type === "assistant") this.assistant(message);
    if (message.type === "user") this.results(message);
    if (message.type === "result") this.result(message);
  }

  private result(message: Extract<SDKMessage, { type: "result" }>): void {
    this.turn.emit({ type: "session", id: message.session_id });
    const said = message.subtype === "success" ? message.result : message.errors.join("\n");
    if (message.is_error) this.failure = said || "Claude Code stopped with an error.";
    this.finish();
  }

  private streamEvent(event: Extract<SDKMessage, { type: "stream_event" }>["event"]): void {
    if (event.type === "message_start") this.messageId = event.message.id;
    if (event.type !== "content_block_delta") return;
    if (event.delta.type === "text_delta") this.turn.emit({ type: "text", delta: event.delta.text });
    else if (event.delta.type === "thinking_delta") this.turn.emit({ type: "reasoning", delta: event.delta.thinking });
    else return;
    this.streamed.add(`${this.messageId}:${String(event.index)}`);
  }

  private assistant(message: Extract<SDKMessage, { type: "assistant" }>): void {
    message.message.content.forEach((block, index) => {
      if (block.type === "tool_use" && message.parent_tool_use_id) this.inner.add(block.id);
      else if (block.type === "tool_use") this.turn.emit({ type: "tool-start", id: block.id, ...splitName(block.name), input: block.input });
      // Text that didn't come streamed.
      else if (block.type === "text" && !message.parent_tool_use_id && !this.streamed.has(`${message.message.id}:${String(index)}`)) this.turn.emit({ type: "text", delta: block.text });
    });
    if (message.error) this.failure ??= message.error;
  }

  private results(message: SDKUserMessage): void {
    const content = message.message.content;
    if (message.parent_tool_use_id || typeof content === "string") return;
    for (const block of content) {
      if (block.type === "tool_result" && !this.inner.has(block.tool_use_id)) this.turn.emit({ type: "tool-end", id: block.tool_use_id, output: resultText(block.content), error: block.is_error === true });
    }
  }
}

async function runTurn(found: Found, turn: AgentTurn): Promise<void> {
  turn.signal.throwIfAborted();
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  turn.signal.addEventListener("abort", onAbort, { once: true });
  const claude = new ClaudeTurn(turn);
  const stderr: string[] = [];
  // Its input stays open until the turn's result: Claude Code asks for permissions over it.
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: turn.prompt }, parent_tool_use_id: null };
    await claude.finished;
  }
  const q = query({ prompt: input(), options: options(found, { ...turn, stderr, abort }) });
  try {
    for await (const message of q) claude.handle(message);
  } catch (error) {
    if (!turn.signal.aborted) claude.failure ??= messageOf(error);
  } finally {
    claude.end();
    turn.signal.removeEventListener("abort", onAbort);
    q.close();
  }
  if (!turn.signal.aborted && claude.failure) throw failure(claude.failure, stderr);
}

/** A failed turn's error, for the user: what Claude Code said, and the end of what it printed. */
function failure(said: string, stderr: string[]): Error {
  if (/authenticat|log ?in|OAuth|expired/i.test(said)) return new Error(`Claude Code isn't signed in: run \`claude auth login\` in a terminal, then try again. (${said})`);
  const tail = stderr.join("").trim().split("\n").slice(-STDERR_SHOWN).join("\n");
  return new Error(tail && !said.includes(tail) ? `${said}\n${tail}` : said);
}

async function listModels(found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  // A session that's never sent anything, only asked what it offers.
  const stop = new AbortController();
  async function* idle(): AsyncGenerator<SDKUserMessage> {
    await new Promise((resolve) => stop.signal.addEventListener("abort", resolve));
    yield* [];
  }
  const q = query({ prompt: idle(), options: { pathToClaudeCodeExecutable: found.path, cwd: os.tmpdir(), env: agentEnv(env, DROP), settingSources: [], persistSession: false } });
  try {
    const listed = await within(q.supportedModels(), ASK_MS);
    return listed.length ? labels(Listed.parse(listed)) : FALLBACK;
  } catch {
    return FALLBACK;
  } finally {
    stop.abort();
    q.close();
  }
}

export const claudeCode: Agent = {
  id: "claude-code",
  name: "Claude Code",
  signIn: "Run `claude auth login` in a terminal (it signs in with your Claude plan), then connect it again.",
  async find(env) {
    const file = findProgram(candidates(env));
    if (!file) return null;
    const said = await exec(file, ["auth", "status"], { env: agentEnv(env, DROP), timeout: ASK_MS }).then((done) => done.stdout, () => "");
    const status = parseAs(said, Status);
    if (!status?.loggedIn) return null;
    const plan = status.subscriptionType;
    return { path: file, how: plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}` : `Signed in (${status.authMethod ?? "Claude"})` };
  },
  models: listModels,
  async run(found, turn) {
    try {
      await runTurn(found, turn);
    } catch (error) {
      // A conversation Claude Code no longer has (its first turn failed before it was saved): a new one.
      if (!turn.session || turn.signal.aborted || !/No conversation found with session ID/i.test(messageOf(error))) throw error;
      await runTurn(found, { ...turn, session: null });
    }
  },
};
