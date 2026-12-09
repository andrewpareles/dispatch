/**
 * Coding agents the user is signed in to with a subscription (Claude Code, Codex, Antigravity),
 * run as their own programs, signed in as they are: no API key. Each works in a chat's worktree
 * with its own tools, and Dispatch's served to it as an MCP server.
 */

/** What an agent does in a turn, as it does it, in order. */
export type AgentEvent =
  /** Its own ID for the conversation: the next turn resumes it. */
  | { type: "session"; id: string }
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  /** `server` is the MCP server's name for an MCP tool ("dispatch" for Dispatch's own), else null. */
  | { type: "tool-start"; id: string; name: string; server: string | null; input: unknown }
  | { type: "tool-end"; id: string; output: string; error: boolean };

/** An MCP server for the agent: Dispatch's tools, over streamable HTTP on localhost. */
export interface McpServer {
  name: string;
  url: string;
  headers: Record<string, string>;
}

/**
 * A chat's turn has Dispatch's tools and may change its worktree, unless it's `readOnly` (a reviewer's). A job of the
 * app's (the router, a writer) only reads, and isn't kept in the agent's history.
 */
export type TurnKind = { kind: "chat"; mcp: McpServer; readOnly: boolean } | { kind: "job" };

export type AgentTurn = TurnKind & {
  cwd: string;
  /** The agent's own ID for the model. */
  model: string;
  /** The conversation to go on with (a "session" event's ID); null starts one. */
  session: string | null;
  prompt: string;
  /** Dispatch's instructions: added to the agent's system prompt (or sent before its first message). */
  instructions: string;
  /** Asks the user before a tool call that changes their machine: the call's ID (if the agent says), what it does ("Run command"), and what it is. */
  approve(ask: { id: string | null; tool: string; summary: string }): Promise<boolean>;
  emit(event: AgentEvent): void;
  /** Stops the turn: `run` settles soon after. */
  signal: AbortSignal;
  /** The user's environment, as their login shell has it. */
  env: Record<string, string>;
};

export interface AgentModel {
  id: string;
  label: string;
}

/** The agent's program, found and signed in: where it is, and how it's signed in, for Settings. */
export interface Found {
  path: string;
  how: string;
}

export interface Agent {
  id: "claude-code" | "codex" | "antigravity" | "mock" | "mock-b";
  name: string;
  /** Its program, if it's here and signed in with the user's own account. */
  find(env: Record<string, string>): Promise<Found | null>;
  /** The models it offers now, its default first. */
  models(found: Found, env: Record<string, string>): Promise<AgentModel[]>;
  /** One turn, to its end (or until stopped); rejects with an Error whose message is for the user. */
  run(found: Found, turn: AgentTurn): Promise<void>;
}

/** The user's environment less what would sign an agent in some other way than its own login: variables starting with any of `drop`. */
export function agentEnv(env: Record<string, string>, drop: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.some((prefix) => name.startsWith(prefix))));
}
