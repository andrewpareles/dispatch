import path from "node:path";
import { z } from "zod";
import { asText } from "../json";
import { RpcError, type Json, type Said } from "./rpc";
import type { AgentEvent, AgentTurn } from "./types";

/** Codex's app-server protocol, as far as it's used here (`codex app-server generate-ts` has it all), and one turn of it. */

const FileUpdate = z.object({ path: z.string() });
const TurnError = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() });
type TurnError = z.infer<typeof TurnError>;
const McpResult = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]), structuredContent: z.unknown().optional(), isError: z.boolean().optional() });

const Item = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agentMessage"), id: z.string(), text: z.string() }),
  z.object({ type: z.literal("reasoning"), id: z.string(), summary: z.array(z.string()).default([]) }),
  z.object({ type: z.literal("commandExecution"), id: z.string(), command: z.string(), status: z.string(), aggregatedOutput: z.string().nullish(), exitCode: z.number().nullish() }),
  z.object({ type: z.literal("fileChange"), id: z.string(), status: z.string(), changes: z.array(FileUpdate).default([]) }),
  z.object({ type: z.literal("mcpToolCall"), id: z.string(), server: z.string(), tool: z.string(), status: z.string(), arguments: z.unknown().optional(), result: McpResult.nullish(), error: z.object({ message: z.string() }).nullish() }),
]);
type Item = z.infer<typeof Item>;
/** Its other tool calls (a web search, a subagent, an image): shown by their type. */
const OtherItem = z.object({ type: z.enum(["dynamicToolCall", "webSearch", "collabAgentToolCall", "imageView", "imageGeneration"]), id: z.string(), status: z.string().optional() });

const Thread = { threadId: z.string().optional() };
const Delta = z.object({ ...Thread, itemId: z.string(), delta: z.string() });
const Notification = z.discriminatedUnion("method", [
  z.object({ method: z.literal("item/agentMessage/delta"), params: Delta }),
  z.object({ method: z.literal("item/reasoning/summaryTextDelta"), params: Delta }),
  z.object({ method: z.literal("item/fileChange/patchUpdated"), params: z.object({ ...Thread, itemId: z.string(), changes: z.array(FileUpdate) }) }),
  z.object({ method: z.literal("item/started"), params: z.object({ ...Thread, item: z.unknown().optional() }) }),
  z.object({ method: z.literal("item/completed"), params: z.object({ ...Thread, item: z.unknown().optional() }) }),
  z.object({ method: z.literal("error"), params: z.object({ ...Thread, error: TurnError, willRetry: z.boolean().default(false) }) }),
  z.object({ method: z.literal("turn/completed"), params: z.object({ ...Thread, turn: z.object({ id: z.string(), status: z.string(), error: TurnError.nullish() }) }) }),
]);
type Notification = z.infer<typeof Notification>;

const Asked = z.discriminatedUnion("method", [
  z.object({ method: z.literal("item/commandExecution/requestApproval"), params: z.object({ itemId: z.string(), command: z.string().nullish(), reason: z.string().nullish() }) }),
  z.object({ method: z.literal("item/fileChange/requestApproval"), params: z.object({ itemId: z.string(), reason: z.string().nullish() }) }),
  z.object({ method: z.literal("item/permissions/requestApproval"), params: z.object({ reason: z.string().nullish(), permissions: z.record(z.string(), z.json()).default({}) }) }),
  z.object({ method: z.literal("mcpServer/elicitation/request"), params: z.object({ serverName: z.string(), message: z.string().nullish(), _meta: z.object({ codex_approval_kind: z.unknown().optional(), tool_name: z.string().nullish() }).partial().nullish() }) }),
  z.object({ method: z.literal("item/tool/requestUserInput"), params: z.unknown().optional() }),
]);
type Asked = z.infer<typeof Asked>;

const NOT_HANDLED = -32601;
const ERRORS: Record<string, string> = { unauthorized: "Codex isn't signed in: run `codex login`.", modelNotFound: "Codex can't use this model.", usageLimitExceeded: "You've hit your ChatGPT plan's Codex limit." };

/** `ls` for Codex's `/bin/zsh -lc 'ls'`. */
const unwrapShell = (command: string) => /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim())?.[2] ?? command;
const shortPath = (cwd: string, file: string) => (path.relative(cwd, file).startsWith("..") ? file : path.relative(cwd, file));
const decision = (allowed: boolean) => ({ decision: allowed ? "accept" : "decline" });

function turnError(error: TurnError | null): Error {
  const message = error?.message.trim() ?? "Codex's turn failed.";
  const info = typeof error?.codexErrorInfo === "string" ? ERRORS[error.codexErrorInfo] : undefined;
  return new Error(info ? `${info} (${message})` : `Codex: ${message}`);
}

/** One turn on its own app-server: its notifications into events, its asks to the user. */
export class CodexTurn {
  threadId: string | null = null;
  turnId: string | null = null;
  private readonly started = new Set<string>();
  private readonly ended = new Set<string>();
  private readonly said = new Map<string, string>();
  private readonly thought = new Set<string>();
  private readonly files = new Map<string, string[]>();
  private lastError: TurnError | null = null;
  finish: () => void = () => undefined;
  fail: (error: Error) => void = () => undefined;
  /** Settles as the turn ends. Failed before it's awaited, it isn't unhandled. */
  readonly done = new Promise<void>((resolve, reject) => Object.assign(this, { finish: resolve, fail: reject }));

  constructor(private readonly turn: AgentTurn) {
    this.done.catch(() => undefined);
  }

  private emit(event: AgentEvent): void {
    // Stopped, only how what was under way ended.
    if (this.turn.signal.aborted && event.type !== "tool-end") return;
    this.turn.emit(event);
  }

  private start(call: { id: string; name: string; server?: string; input: unknown }): void {
    if (this.started.has(call.id)) return;
    this.started.add(call.id);
    this.emit({ type: "tool-start", id: call.id, name: call.name, server: call.server ?? null, input: call.input });
  }

  private end(call: { id: string; output: string; error: boolean }): void {
    if (!this.started.has(call.id) || this.ended.has(call.id)) return;
    this.ended.add(call.id);
    this.emit({ type: "tool-end", ...call });
  }

  private startEdit(id: string, changes: { path: string }[]): void {
    if (changes.length) this.files.set(id, changes.map((c) => shortPath(this.turn.cwd, c.path)));
    const files = this.files.get(id);
    if (files) this.start({ id, name: "apply_patch", input: { files: files.join(", ") } });
  }

  private startItem(raw: unknown): void {
    const item = Item.safeParse(raw);
    if (!item.success) {
      const other = OtherItem.safeParse(raw);
      if (other.success) this.start({ id: other.data.id, name: other.data.type, input: {} });
      return;
    }
    const known = item.data;
    if (known.type === "commandExecution") this.start({ id: known.id, name: "shell", input: { command: unwrapShell(known.command) } });
    if (known.type === "fileChange") this.startEdit(known.id, known.changes);
    if (known.type === "mcpToolCall") this.start({ id: known.id, name: known.tool, server: known.server, input: known.arguments ?? {} });
  }

  private endItem(raw: unknown): void {
    this.startItem(raw);
    const item = Item.safeParse(raw);
    if (item.success) return this.endKnown(item.data);
    const other = OtherItem.safeParse(raw);
    if (other.success) this.end({ id: other.data.id, output: other.data.status === "failed" ? "Failed." : "Done.", error: other.data.status === "failed" });
  }

  private endKnown(item: Item): void {
    switch (item.type) {
      case "agentMessage":
        return this.unstreamed(item);
      case "reasoning":
        return this.unthought(item);
      case "commandExecution":
        return this.end(commandOutcome(item));
      case "fileChange":
        return this.end({ id: item.id, output: item.status === "completed" ? `Edited ${this.files.get(item.id)?.join(", ") ?? "files"}.` : `The edit was ${item.status}.`, error: item.status !== "completed" });
      case "mcpToolCall":
        return this.end(mcpOutcome(item));
    }
  }

  /** Its thinking, summed up, if none of it came streamed. */
  private unthought(item: { id: string; summary: string[] }): void {
    if (!this.thought.has(item.id) && item.summary.length) this.emit({ type: "reasoning", delta: item.summary.join("\n\n") });
  }

  /** What of an agent message didn't come streamed. */
  private unstreamed(item: { id: string; text: string }): void {
    const sent = this.said.get(item.id) ?? "";
    if (item.text !== sent) this.emit({ type: "text", delta: item.text.startsWith(sent) ? item.text.slice(sent.length) : item.text });
  }

  notified(said: Said): void {
    const parsed = Notification.safeParse(said);
    // Its subagents' threads run in this process too: only this thread's are shown.
    if (parsed.success && (parsed.data.params.threadId ?? this.threadId) === this.threadId) this.handle(parsed.data);
  }

  private handle(note: Notification): void {
    switch (note.method) {
      case "item/agentMessage/delta":
        this.said.set(note.params.itemId, (this.said.get(note.params.itemId) ?? "") + note.params.delta);
        return this.emit({ type: "text", delta: note.params.delta });
      case "item/reasoning/summaryTextDelta":
        this.thought.add(note.params.itemId);
        return this.emit({ type: "reasoning", delta: note.params.delta });
      case "item/fileChange/patchUpdated":
        return this.startEdit(note.params.itemId, note.params.changes);
      case "item/started":
        return this.startItem(note.params.item);
      case "item/completed":
        return this.endItem(note.params.item);
      case "error":
        if (!note.params.willRetry) this.lastError = note.params.error;
        return;
      case "turn/completed":
        return this.completed(note.params.turn);
    }
  }

  private completed(turn: { id: string; status: string; error?: TurnError | null | undefined }): void {
    if (this.turnId !== null && turn.id !== this.turnId) return;
    if (turn.status === "failed") this.fail(turnError(turn.error ?? this.lastError));
    else this.finish();
  }

  async requested(said: Said): Promise<Json> {
    const parsed = Asked.safeParse(said);
    if (!parsed.success) throw new RpcError(`Dispatch doesn't handle ${said.method}.`, NOT_HANDLED);
    return this.answer(parsed.data);
  }

  private async answer(asked: Asked): Promise<Json> {
    switch (asked.method) {
      case "item/commandExecution/requestApproval":
        return this.approveCommand(asked.params);
      case "item/fileChange/requestApproval":
        return this.approveEdit(asked.params);
      case "item/permissions/requestApproval": {
        const allowed = await this.turn.approve({ id: null, tool: "Grant access", summary: asked.params.reason ?? "More access" });
        return { permissions: allowed ? asked.params.permissions : {}, scope: "turn" };
      }
      case "mcpServer/elicitation/request":
        return this.approveMcp(asked.params);
      case "item/tool/requestUserInput":
        return { answers: {} };
    }
  }

  private async approveEdit(asked: { itemId: string; reason?: string | null | undefined }): Promise<Json> {
    this.startEdit(asked.itemId, []);
    return decision(await this.turn.approve({ id: asked.itemId, tool: "Edit files", summary: this.files.get(asked.itemId)?.join(", ") ?? asked.reason ?? "Files" }));
  }

  private async approveCommand(asked: { itemId: string; command?: string | null | undefined; reason?: string | null | undefined }): Promise<Json> {
    const command = unwrapShell(asked.command ?? "");
    this.start({ id: asked.itemId, name: "shell", input: { command } });
    return decision(await this.turn.approve({ id: asked.itemId, tool: "Run command", summary: command || (asked.reason ?? "A command") }));
  }

  /** Codex's own ask before an MCP tool call (Dispatch's are allowed); a server's own form, the app can't show. */
  private async approveMcp(asked: { serverName: string; message?: string | null | undefined; _meta?: { codex_approval_kind?: unknown; tool_name?: string | null | undefined } | null | undefined }): Promise<Json> {
    const ours = this.turn.kind === "chat" && asked.serverName === this.turn.mcp.name;
    const codexAsks = asked._meta?.codex_approval_kind !== undefined;
    const allowed = codexAsks && (ours || (await this.turn.approve({ id: null, tool: "Use tool", summary: `${asked.serverName}: ${asked._meta?.tool_name ?? asked.message ?? ""}` })));
    return { action: allowed ? "accept" : "decline", content: null, _meta: null };
  }
}

/** What a command gave back. */
function commandOutcome(item: Extract<Item, { type: "commandExecution" }>): { id: string; output: string; error: boolean } {
  if (item.status === "declined") return { id: item.id, output: "The user didn't allow this command.", error: true };
  return { id: item.id, output: item.aggregatedOutput ?? "", error: item.status !== "completed" || (item.exitCode ?? 0) !== 0 };
}

/** What an MCP tool call gave back: its error, its structured content, or its text. */
function mcpOutcome(item: Extract<Item, { type: "mcpToolCall" }>): { id: string; output: string; error: boolean } {
  if (item.error) return { id: item.id, output: item.error.message, error: true };
  const result = item.result;
  const structured = result?.structuredContent ?? null;
  const output = structured === null ? (result?.content ?? []).map((c) => c.text ?? "").join("\n") : asText(structured);
  return { id: item.id, output, error: item.status === "failed" || result?.isError === true };
}
