import { randomUUID } from "node:crypto";
import type { ToolSet, UIMessageChunk } from "ai";
import { serve, type McpContent, type Tool } from "./bridge";
import type { Agent, AgentEvent, AgentTurn, Found } from "./types";

/**
 * A reply from an agent's model: one of its turns, its words and tool calls written as the chunks a reply from an API
 * key's model is (so the windows draw it, and it's saved, the same way). The app's tools go to it as an MCP server: each
 * call is written as a call of that tool, as the app's own loop writes it; the agent's own tools (an ACP agent's, which
 * can't be turned off), as calls of tools of its own.
 */

export interface AgentReply {
  agent: Agent;
  found: Found;
  /** The agent's own ID for the model; "" for its default. */
  model: string;
  effort: string | null;
  /** Its conversation to go on with; null starts one. */
  session: string | null;
  prompt: string;
  system: string;
  cwd: string;
  tools: ToolSet;
  ephemeral: boolean;
  env: Record<string, string>;
  signal: AbortSignal;
  /** Asks the user before a call of the agent's own tools that changes their machine. */
  approve: AgentTurn["approve"];
  write: (chunk: UIMessageChunk) => void;
}

/** A tool's description: its own, or (one made from the chat's context) what it gives with none. */
function describe(tool: ToolSet[string]): string {
  const { description } = tool as { description?: unknown };
  if (typeof description === "string") return description;
  try {
    return typeof description === "function" ? String((description as (o: object) => unknown)({ context: {} })) : "";
  } catch {
    return "";
  }
}

/** A call's output, as the agent gets it: as the tool has the model get it (its images too), else as text. */
async function contentOf(tool: ToolSet[string], call: { toolCallId: string; input: unknown; output: unknown }): Promise<McpContent[]> {
  const toModel = (tool as { toModelOutput?: (o: typeof call) => unknown }).toModelOutput;
  const shaped = (toModel ? await toModel(call) : { type: typeof call.output === "string" ? "text" : "json", value: call.output }) as { type: string; value: unknown };
  if (shaped.type === "text" || shaped.type === "error-text") return [{ type: "text", text: String(shaped.value) }];
  if (shaped.type !== "content" || !Array.isArray(shaped.value)) return [{ type: "text", text: JSON.stringify(shaped.value ?? null) }];
  return (shaped.value as { type: string; text?: string; data?: unknown; mediaType?: string }[]).map((part): McpContent => {
    const data = typeof part.data === "string" ? part.data : (part.data as { type?: string; data?: unknown } | undefined)?.type === "data" ? (part.data as { data: unknown }).data : null;
    if (part.mediaType?.startsWith("image/") && typeof data === "string") return { type: "image", data, mimeType: part.mediaType };
    return { type: "text", text: part.text ?? (data === null ? "[a file]" : `[a ${part.mediaType ?? "file"}]`) };
  });
}

/** The app's tools, as an MCP server's: each call written as the app's loop writes it, then run as it runs it. */
async function mcpTools(tools: ToolSet, at: { write: (chunk: UIMessageChunk) => void; closeText: () => void }): Promise<Record<string, Tool>> {
  const { asSchema } = await import("ai");
  const served: Record<string, Tool> = {};
  for (const [name, tool] of Object.entries(tools)) {
    const execute = (tool as { execute?: (input: unknown, options: object) => unknown }).execute;
    if (!execute) continue;
    const schema = asSchema((tool as { inputSchema: Parameters<typeof asSchema>[0] }).inputSchema);
    served[name] = {
      description: describe(tool),
      inputSchema: await schema.jsonSchema,
      call: async (args, signal) => {
        const toolCallId = randomUUID();
        at.closeText();
        const checked = schema.validate ? await schema.validate(args) : { success: true as const, value: args };
        if (!checked.success) {
          at.write({ type: "tool-input-error", toolCallId, toolName: name, input: args, errorText: checked.error.message });
          throw new Error(`Invalid input for ${name}: ${checked.error.message}`);
        }
        at.write({ type: "tool-input-available", toolCallId, toolName: name, input: checked.value });
        try {
          let output = await execute(checked.value, { toolCallId, messages: [], abortSignal: signal, context: {} });
          // A tool that streams its output gives its last.
          if (output && typeof output === "object" && Symbol.asyncIterator in output) {
            for await (const part of output as AsyncIterable<unknown>) output = part;
          }
          at.write({ type: "tool-output-available", toolCallId, output });
          return await contentOf(tool, { toolCallId, input: checked.value, output });
        } catch (error) {
          at.write({ type: "tool-output-error", toolCallId, errorText: error instanceof Error ? error.message : String(error) });
          throw error;
        }
      },
    };
  }
  return served;
}

/** Runs the turn, writing its chunks (from its first step's start to its last's finish); the agent's conversation after it. */
export async function agentReply(reply: AgentReply): Promise<{ session: string | null }> {
  let session = reply.session;
  let text: string | null = null;
  const closeText = () => {
    if (text) reply.write({ type: "text-end", id: text });
    text = null;
  };
  const own = new Set<string>();
  const on = (event: AgentEvent) => {
    switch (event.type) {
      case "session":
        session = event.id;
        return;
      case "text":
        if (!event.delta) return;
        if (!text) {
          text = randomUUID();
          reply.write({ type: "text-start", id: text });
        }
        return reply.write({ type: "text-delta", id: text, delta: event.delta });
      case "reasoning":
        // Not shown, as the app's own loop shows none.
        return;
      case "tool-start":
        // The app's own tools write their calls themselves (above).
        if (event.server === "dispatch") return;
        closeText();
        own.add(event.id);
        return reply.write({ type: "tool-input-available", toolCallId: event.id, toolName: event.server ? `${event.server}: ${event.name}` : event.name, input: event.input ?? {}, dynamic: true });
      case "tool-end":
        if (!own.delete(event.id)) return;
        return reply.write(event.error ? { type: "tool-output-error", toolCallId: event.id, errorText: event.output || "Failed.", dynamic: true } : { type: "tool-output-available", toolCallId: event.id, output: event.output, dynamic: true });
    }
  };
  const controller = new AbortController();
  const stop = () => controller.abort();
  reply.signal.addEventListener("abort", stop, { once: true });
  const served = Object.keys(reply.tools).length ? await serve(await mcpTools(reply.tools, { write: reply.write, closeText }), controller.signal) : null;
  reply.write({ type: "start-step" });
  try {
    await reply.agent.run(reply.found, {
      cwd: reply.cwd,
      model: reply.model,
      effort: reply.effort,
      session: reply.session,
      prompt: reply.prompt,
      system: reply.system,
      mcp: served?.mcp ?? null,
      ephemeral: reply.ephemeral,
      approve: reply.approve,
      emit: on,
      signal: reply.signal,
      env: reply.env,
    });
  } finally {
    closeText();
    for (const id of own) reply.write({ type: "tool-output-error", toolCallId: id, errorText: reply.signal.aborted ? "Stopped." : "It didn't finish.", dynamic: true });
    reply.write({ type: "finish-step" });
    served?.stop();
    reply.signal.removeEventListener("abort", stop);
  }
  return { session };
}
