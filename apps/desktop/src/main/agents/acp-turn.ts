import { z } from "zod";
import { asText, parseAs } from "../json";
import { RpcError, type Json, type Said } from "./rpc";
import type { AgentTurn } from "./types";

/** The Agent Client Protocol as Antigravity speaks it, as far as it's used here (agentclientprotocol.com has it all), and one turn of it. */

const Text = z.object({ type: z.string(), text: z.string().optional() });
const ToolCall = z.object({
  toolCallId: z.string(),
  name: z.string().optional(),
  title: z.string().optional(),
  kind: z.string().optional(),
  status: z.string().optional(),
  rawInput: z.unknown().optional(),
  args: z.unknown().optional(),
  rawOutput: z.unknown().optional(),
  content: z.array(z.object({ type: z.string(), content: Text.optional(), path: z.string().optional() })).nullish(),
});
type ToolCall = z.infer<typeof ToolCall>;
const Update = z.discriminatedUnion("sessionUpdate", [
  z.object({ sessionUpdate: z.literal("agent_message_chunk"), content: Text }),
  z.object({ sessionUpdate: z.literal("agent_thought_chunk"), content: Text }),
  ToolCall.extend({ sessionUpdate: z.literal("tool_call") }),
  ToolCall.extend({ sessionUpdate: z.literal("tool_call_update") }),
]);
type Update = z.infer<typeof Update>;
const SessionUpdate = z.object({ sessionId: z.string(), update: Update });
const Permission = z.object({ toolCall: ToolCall, options: z.array(z.object({ optionId: z.string(), kind: z.string().optional() })) });
const Fields = z.record(z.string(), z.unknown()).catch({});

const NOT_HANDLED = -32601;
const EDITS = new Set(["edit", "delete", "move"]);

interface Described {
  name: string;
  server: string | null;
  input: z.infer<typeof Fields>;
}

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** A tool's own name: Antigravity gives it as `name`; else from its title ("Run mcp_dispatch_run_tests"). */
const toolName = (call: ToolCall) => call.name ?? /^Run (\S+)$/.exec(call.title ?? "")?.[1] ?? call.title ?? call.kind ?? "tool";

/** What a call is: its tool's name (an MCP tool's without its prefix: `mcp_<server>_<tool>`, or through call_mcp_tool), its MCP server, its arguments. */
function describe(call: ToolCall, mcp: string | null): Described {
  const name = toolName(call);
  const input = Object.fromEntries(Object.entries(Fields.parse(call.rawInput ?? call.args)).filter(([key]) => key !== "toolSummary"));
  if (name === "call_mcp_tool") return viaCallMcpTool(input);
  const ours = mcp === null ? null : `mcp_${mcp.replace(/[^A-Za-z0-9_]/g, "_")}_`;
  if (ours && name.startsWith(ours)) return { name: name.slice(ours.length), server: mcp, input };
  const [, server = null, tool = name] = /^mcp_([^_]+)_(.+)$/.exec(name) ?? [];
  return { name: tool, server, input };
}

/** An MCP tool loaded as it's needed: call_mcp_tool's own arguments name it, and give its arguments as JSON. */
function viaCallMcpTool(input: z.infer<typeof Fields>): Described {
  const args = str(input.Arguments);
  return { name: str(input.ToolName), server: str(input.ServerName), input: parseAs(args || "{}", Fields) ?? { arguments: args } };
}

/** What a finished call gave back: its text, else what it did to files, else its raw output. */
function outputOf(call: ToolCall): string {
  const parts = (call.content ?? []).map((part) => (part.type === "diff" && part.path ? `Edited ${part.path}` : (part.content?.text ?? "")));
  const said = parts.filter(Boolean).join("\n") || asText(call.rawOutput);
  if (said) return said;
  return call.status === "failed" ? "Failed." : "Done.";
}

/** What the user's asked to allow for a call: what it does, and what it is. */
function askFor(call: ToolCall, described: Described): { tool: string; summary: string } {
  if (described.server) return { tool: "Use tool", summary: `${described.server}: ${described.name}` };
  const tool = call.kind === "execute" ? "Run command" : EDITS.has(call.kind ?? "") ? "Edit files" : described.name;
  return { tool, summary: str(described.input.CommandLine) || (call.title ?? described.name) };
}

const failed = (call: ToolCall) => {
  const exit = Fields.parse(call.rawOutput).exit_code;
  return call.status === "failed" || (typeof exit === "number" && exit !== 0);
};

/** One turn on its own server: the session's updates into events, its asks to the user. */
export class AcpTurn {
  sessionId: string | null = null;
  /** Updates before the prompt (a loaded session's history, replayed) aren't this turn's. */
  live = false;
  private readonly started = new Map<string, Described>();
  private readonly ended = new Set<string>();

  constructor(private readonly turn: AgentTurn) {}

  updated(said: Said): void {
    const note = SessionUpdate.safeParse(said.params);
    if (said.method === "session/update" && note.success && this.live && note.data.sessionId === this.sessionId) this.handle(note.data.update);
  }

  private handle(update: Update): void {
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        return this.turn.emit({ type: "text", delta: update.content.text ?? "" });
      case "agent_thought_chunk":
        return this.turn.emit({ type: "reasoning", delta: update.content.text ?? "" });
      case "tool_call":
      case "tool_call_update":
        this.start(update);
        return this.end(update);
    }
  }

  /** Reports a call's start, once; gives what it is. */
  private start(call: ToolCall): Described {
    const known = this.started.get(call.toolCallId);
    if (known) return known;
    const described = describe(call, this.turn.kind === "chat" ? this.turn.mcp.name : null);
    this.started.set(call.toolCallId, described);
    this.turn.emit({ type: "tool-start", id: call.toolCallId, ...described });
    return described;
  }

  private end(call: ToolCall): void {
    if (this.ended.has(call.toolCallId) || (call.status !== "completed" && call.status !== "failed")) return;
    this.ended.add(call.toolCallId);
    this.turn.emit({ type: "tool-end", id: call.toolCallId, output: outputOf(call), error: failed(call) });
  }

  /** Ends the calls still under way as the turn ends. */
  endAll(output: string): void {
    for (const id of this.started.keys()) if (!this.ended.has(id)) this.turn.emit({ type: "tool-end", id, output, error: output !== "Done." });
    this.started.clear();
  }

  async permission(said: Said): Promise<Json> {
    if (said.method !== "session/request_permission") throw new RpcError(`Dispatch doesn't handle ${said.method}.`, NOT_HANDLED);
    const { toolCall, options } = Permission.parse(said.params);
    const described = this.start(toolCall);
    // Dispatch's own tools don't ask; what a read-only chat asks for (to change something) is refused.
    const ours = this.turn.kind === "chat" && described.server === this.turn.mcp.name;
    const reads = this.turn.kind === "job" || this.turn.readOnly;
    const allowed = ours || (!reads && (await this.turn.approve({ id: toolCall.toolCallId, ...askFor(toolCall, described) })));
    const [once, always] = allowed ? (["allow_once", "allow_always"] as const) : (["reject_once", "reject_always"] as const);
    const option = this.turn.signal.aborted ? undefined : (options.find((o) => o.kind === once) ?? options.find((o) => o.kind === always));
    return { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
  }
}
