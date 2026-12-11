/**
 * Coding agents run as their own programs, signed in as the user is in them (a Claude, ChatGPT, Google, Copilot or Cursor
 * plan, or whatever their own login is): Claude Code, Codex, and every agent that speaks the Agent Client Protocol. A reply
 * from one of their models is one of their turns, in the chat's worktree, with this app's system prompt and its tools,
 * served to it as an MCP server (bridge.ts); where an agent lets its own tools be turned off, they are, so a reply works as
 * one from an API key's model does.
 */

/** What an agent does in a turn, as it does it, in order. */
export type AgentEvent =
  /** Its own ID for the conversation: the next turn goes on with it. */
  | { type: "session"; id: string }
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  /** A call of a tool of its own (or another MCP server's); `server` is the MCP server's name for an MCP tool, else null. */
  | { type: "tool-start"; id: string; name: string; server: string | null; input: unknown }
  | { type: "tool-end"; id: string; output: string; error: boolean };

/** An MCP server for the agent: the app's tools, over streamable HTTP on localhost. */
export interface McpServer {
  name: string;
  url: string;
  headers: Record<string, string>;
}

export interface AgentTurn {
  cwd: string;
  /** The agent's own ID for the model; "" for its default. */
  model: string;
  /** How hard it thinks, for an agent that takes it (Codex's "low" … "xhigh"); null, its default. */
  effort: string | null;
  /** The conversation to go on with (a "session" event's ID); null starts one. */
  session: string | null;
  prompt: string;
  /** The app's system prompt: in place of the agent's own where it takes one, else added to it or sent first. */
  system: string;
  /** The app's tools; none for a turn that only answers (a title, say). */
  mcp: McpServer | null;
  /** Not kept in the agent's history (a subagent's, which reports and is done). */
  ephemeral: boolean;
  /** Asks the user before a call of the agent's own tools that changes their machine: its ID (if the agent says), what it does ("Run command"), what it is. */
  approve: (ask: { id: string | null; tool: string; summary: string }) => Promise<boolean>;
  emit: (event: AgentEvent) => void;
  /** Stops the turn: `run` settles soon after. */
  signal: AbortSignal;
  /** The user's environment, as their login shell has it. */
  env: Record<string, string>;
}

export interface AgentModel {
  id: string;
  label: string;
  /** The efforts it takes, least first (Codex's); none, for one whose effort isn't set here. */
  efforts?: string[];
  defaultEffort?: string;
}

/** The agent's program, found and signed in: where it is, and how it's signed in ("Claude Max"), for Settings. */
export interface Found {
  path: string;
  how: string;
  /** Arguments it's started with, before its own (an ACP agent's `acp`, say). */
  args?: string[];
}

export interface Agent {
  /** Its provider's ID in the app: "claude-code", "codex", "gemini-cli", … */
  id: string;
  name: string;
  /** How to sign in, for when it isn't found ("Run `claude auth login` in a terminal"). */
  signIn: string;
  /** Its program, if it's here and signed in. */
  find: (env: Record<string, string>) => Promise<Found | null>;
  /** The models it offers now, its default first. */
  models: (found: Found, env: Record<string, string>) => Promise<AgentModel[]>;
  /** One turn, to its end (or until stopped); rejects with an Error whose message is for the user. */
  run: (found: Found, turn: AgentTurn) => Promise<void>;
}

/** The user's environment less what would sign an agent in some other way than its own login: variables starting with any of `drop`. */
export function agentEnv(env: Record<string, string>, drop: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.some((prefix) => name.startsWith(prefix))));
}

export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
