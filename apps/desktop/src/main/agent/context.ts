import type { LanguageModel, Tool } from "ai";
import type { BrowserWindow } from "electron";
import path from "node:path";

/** What every tool needs to know about the chat it's working for. */
export interface ToolContext {
  threadId: string;
  /** The chat's worktree: commands run in it, and file paths are relative to it. null: the chat has no folder. */
  cwd: string | null;
  /** Its branch, or its folder's name for a detached HEAD. */
  worktreeLabel: string;
  /** The window that asked for the reply, which holds the browser and terminal panels. */
  window: BrowserWindow | null;
  model: LanguageModel;
  signal: AbortSignal;
  /** Asks the user before something that changes their machine; false if they decline. */
  approve(toolCallId: string, tool: string, summary: string): Promise<boolean>;
}

/**
 * `tool()` from the AI SDK. That package is ESM-only, so this CommonJS code can't require it;
 * the function does nothing but tie the input schema's type to `execute`.
 */
export function tool<INPUT, OUTPUT>(definition: Tool<INPUT, OUTPUT>): Tool<INPUT, OUTPUT> {
  return definition;
}

/** A chat's context when it has a worktree, for the tools that need one. */
export type WorktreeContext = ToolContext & { cwd: string };

/** Throws (so the model sees why) unless the user allows it. */
export async function approve(ctx: ToolContext, toolCallId: string, tool: string, summary: string): Promise<void> {
  if (!(await ctx.approve(toolCallId, tool, summary))) throw new Error("The user declined this.");
}

/** The absolute path of `file`, which must be inside the worktree. */
export function inside(ctx: WorktreeContext, file: string): string {
  const full = path.resolve(ctx.cwd, file);
  const relative = path.relative(ctx.cwd, full);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`${file} is outside this worktree (${ctx.cwd}).`);
  return full;
}
