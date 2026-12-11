import { randomUUID } from "node:crypto";
import type { ToolSet, UIMessageChunk } from "ai";
import { serve, type McpContent, type Tool } from "./bridge";
import type { Agent, AgentEvent, AgentTurn, Found } from "./types";

/**
 * A reply from an agent's model: one of its turns, its words and tool calls written as the chunks a reply from an API
 * key's model is (so the windows draw it, and it's saved, the same way). The app's tools go to it as an MCP server, each
 * call written as the app's own loop writes it; the agent's own tools (an ACP agent's, which can't be turned off), as
 * calls of tools of its own.
 */

type AppTool = ToolSet[string];
type ModelOutput = Awaited<ReturnType<NonNullable<AppTool["toModelOutput"]>>>;
type OutputPart = Extract<ModelOutput, { type: "content" }>["value"][number];

type AgentReply = Omit<AgentTurn, "mcp" | "emit"> & { agent: Agent; found: Found; tools: ToolSet; write: (chunk: UIMessageChunk) => void };

/** A tool's description: its own, or (one made from the chat's context) what it gives with none. */
function describe(tool: AppTool): string {
  try {
    return typeof tool.description === "function" ? tool.description({ context: {} }) : (tool.description ?? "");
  } catch {
    return "";
  }
}

function contentPart(part: OutputPart): McpContent {
  if (part.type === "text") return { type: "text", text: part.text };
  const data = "data" in part ? (typeof part.data === "string" ? part.data : part.data.type === "data" ? part.data.data : null) : null;
  const mediaType = "mediaType" in part ? part.mediaType : undefined;
  if (mediaType?.startsWith("image/") && typeof data === "string") return { type: "image", data, mimeType: mediaType };
  return { type: "text", text: data === null ? "[a file]" : `[a ${mediaType ?? "file"}]` };
}

/** A call's output, as the agent gets it: as the tool has the model get it (its images too), else as text. */
async function contentOf(tool: AppTool, call: { toolCallId: string; input: unknown; output: unknown }): Promise<McpContent[]> {
  if (!tool.toModelOutput) return [{ type: "text", text: typeof call.output === "string" ? call.output : JSON.stringify(call.output ?? null) }];
  const shaped = await tool.toModelOutput(call);
  if (shaped.type === "text" || shaped.type === "error-text") return [{ type: "text", text: shaped.value }];
  if (shaped.type === "content") return shaped.value.map(contentPart);
  return [{ type: "text", text: JSON.stringify("value" in shaped ? shaped.value : null) }];
}

const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> => typeof value === "object" && value !== null && Symbol.asyncIterator in value;

/** The app's tools, as an MCP server's: each call written as the app's loop writes it, then run as it runs it. */
async function mcpTools(tools: ToolSet, at: { write: (chunk: UIMessageChunk) => void; closeText: () => void }): Promise<Map<string, Tool>> {
  const { asSchema } = await import("ai");
  const served = new Map<string, Tool>();
  for (const [name, tool] of Object.entries(tools)) {
    const execute = tool.execute;
    if (!execute) continue;
    const schema = asSchema(tool.inputSchema);
    const jsonSchema: unknown = await schema.jsonSchema;
    served.set(name, {
      description: describe(tool),
      inputSchema: typeof jsonSchema === "object" && jsonSchema !== null ? jsonSchema : {},
      call: async (args, signal) => {
        const toolCallId = randomUUID();
        at.closeText();
        const checked = schema.validate ? await schema.validate(args) : { success: true as const, value: args };
        if (!checked.success) {
          at.write({ type: "tool-input-error", toolCallId, toolName: name, input: args, errorText: checked.error.message });
          throw new Error(`Invalid input for ${name}: ${checked.error.message}`);
        }
        const input: unknown = checked.value;
        at.write({ type: "tool-input-available", toolCallId, toolName: name, input });
        try {
          let output: unknown = await execute(input, { toolCallId, messages: [], abortSignal: signal, context: {} });
          // A tool that streams its output gives its last.
          if (isAsyncIterable(output)) for await (const part of output) output = part;
          at.write({ type: "tool-output-available", toolCallId, output });
          return await contentOf(tool, { toolCallId, input, output });
        } catch (error) {
          at.write({ type: "tool-output-error", toolCallId, errorText: error instanceof Error ? error.message : String(error) });
          throw error;
        }
      },
    });
  }
  return served;
}

export async function agentReply({ agent, found, tools, write, ...turn }: AgentReply): Promise<{ session: string | null }> {
  let session = turn.session;
  let text: string | null = null;
  const closeText = () => {
    if (text) write({ type: "text-end", id: text });
    text = null;
  };
  /** The calls of the agent's own tools under way: the app's own write their calls themselves (mcpTools). */
  const own = new Set<string>();
  const emit = (event: AgentEvent) => {
    switch (event.type) {
      case "session":
        session = event.id;
        return;
      case "text":
        if (!event.delta) return;
        if (!text) {
          text = randomUUID();
          write({ type: "text-start", id: text });
        }
        return write({ type: "text-delta", id: text, delta: event.delta });
      case "tool-start":
        if (event.server === "dispatch") return;
        closeText();
        own.add(event.id);
        return write({ type: "tool-input-available", toolCallId: event.id, toolName: event.server ? `${event.server}: ${event.name}` : event.name, input: event.input ?? {}, dynamic: true });
      case "tool-end":
        if (!own.delete(event.id)) return;
        return write(event.error ? { type: "tool-output-error", toolCallId: event.id, errorText: event.output || "Failed.", dynamic: true } : { type: "tool-output-available", toolCallId: event.id, output: event.output, dynamic: true });
    }
  };
  const served = await serve(await mcpTools(tools, { write, closeText }), turn.signal);
  write({ type: "start-step" });
  try {
    await agent.run(found, { ...turn, mcp: served.mcp, emit });
  } finally {
    closeText();
    for (const id of own) write({ type: "tool-output-error", toolCallId: id, errorText: turn.signal.aborted ? "Stopped." : "It didn't finish.", dynamic: true });
    write({ type: "finish-step" });
    served.stop();
  }
  return { session };
}
