import { z } from "zod";

/**
 * Coding agents run as the user's own programs, signed in as the user is in them (Claude Code, Codex, ACP agents). A reply
 * from one is one of its turns in the chat's worktree, with the app's system prompt and its tools over MCP (bridge.ts).
 */

/** `server`: an MCP tool's server; null for a tool of the agent's own. */
export type AgentEvent =
  | { type: "session"; id: string }
  | { type: "text"; delta: string }
  | { type: "tool-start"; id: string; name: string; server: string | null; input: unknown }
  | { type: "tool-end"; id: string; output: string; error: boolean };

/** A tool call as it starts: its tool, the tool's server, and its input. */
export type Call = Omit<Extract<AgentEvent, { type: "tool-start" }>, "type" | "id">;

/** A turn's tool calls, each reported started once, then ended once. */
export class Calls<C extends Call = Call> {
  private readonly started = new Map<string, C>();
  private readonly ended = new Set<string>();

  constructor(private readonly emit: (event: AgentEvent) => void) {}

  /** Reports a call's start, once: what it is, as it was first said. */
  start(id: string, call: C): C {
    const known = this.started.get(id);
    if (known) return known;
    this.started.set(id, call);
    this.emit({ type: "tool-start", id, ...call });
    return call;
  }

  end(id: string, outcome: { output: string; error: boolean }): void {
    if (!this.started.has(id) || this.ended.has(id)) return;
    this.ended.add(id);
    this.emit({ type: "tool-end", id, ...outcome });
  }

  /** Ends the calls still under way as the turn ends, with `output` ("Done.", or why not, an error). */
  endAll(output: string): void {
    for (const id of this.started.keys()) if (!this.ended.has(id)) this.emit({ type: "tool-end", id, output, error: output !== "Done." });
    this.started.clear();
  }
}

/** The app's tools: an MCP server over streamable HTTP on localhost, which takes `token` as a bearer token. */
export interface McpServer {
  name: string;
  url: string;
  token: string;
}

export interface AgentTurn {
  cwd: string;
  /** The agent's own ID for the model; "" for its default. */
  model: string;
  effort: string | null;
  /** A "session" event's ID to go on with; null starts a conversation. */
  session: string | null;
  prompt: string;
  system: string;
  /** None for a turn that only answers (a quick question). */
  mcp: McpServer | null;
  /** Not kept in the agent's history (a subagent's). */
  ephemeral: boolean;
  /** Asks the user before a call of the agent's own tools that changes their machine. */
  approve: (ask: { id: string | null; tool: string; summary: string }) => Promise<boolean>;
  emit: (event: AgentEvent) => void;
  signal: AbortSignal;
  env: Record<string, string>;
}

export const AgentModel = z.object({ id: z.string(), label: z.string(), efforts: z.array(z.string()).optional(), defaultEffort: z.string().optional() });
export type AgentModel = z.infer<typeof AgentModel>;

/** Its program, and how it's signed in ("Claude Max"); `args`, those an older build kept for it (cli-agents.json), before its own. */
export const Found = z.object({ path: z.string(), how: z.string(), args: z.array(z.string()).optional() });
export type Found = z.infer<typeof Found>;

export interface Agent {
  /** Its provider's ID: "claude-code", "codex", "gemini-cli", … */
  id: string;
  name: string;
  /** How to sign in, for when it isn't found. */
  signIn: string;
  find: (env: Record<string, string>) => Promise<Found | null>;
  /** Its default first. */
  models: (found: Found, env: Record<string, string>) => Promise<AgentModel[]>;
  /** Rejects with an Error whose message is for the user. */
  run: (found: Found, turn: AgentTurn) => Promise<void>;
}

/** The user's environment less the variables starting with any of `drop`: those that would sign the agent in another way. */
export function agentEnv(env: Record<string, string>, drop: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.some((prefix) => name.startsWith(prefix))));
}

export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** `message`, said to be `name`'s unless it says so already (or is ours: "Couldn't start …"). */
export const saidBy = (name: string, message: string) => (message.startsWith(name) || message.startsWith("Couldn't") ? message : `${name}: ${message}`);
