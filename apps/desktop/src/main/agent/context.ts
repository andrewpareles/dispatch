import type { anthropic } from "@ai-sdk/anthropic";
import type { LanguageModel, Tool, ToolSet } from "ai";
import type { BrowserWindow } from "electron";
import path from "node:path";
import type { Item } from "../../shared/specState";
import type { Question, RequestAnswer, Tests } from "../../shared/types";
import type { BranchAccess } from "../branches";

/** What every tool needs to know about the chat it's working for. */
export interface ToolContext {
  threadId: string;
  /** The chat's project; null outside one. */
  projectId: string | null;
  /** The chat's worktree: commands run in it, and file paths are relative to it. null: the chat has no folder. */
  cwd: string | null;
  /** Its branch, or its folder's name for a detached HEAD. */
  worktreeLabel: string;
  /** The window that asked for the reply, which holds the browser and terminal panels. */
  window: BrowserWindow | null;
  model: LanguageModel;
  signal: AbortSignal;
  /** Asks the user before something that changes their machine; false if they decline. */
  approve: (toolCallId: string, tool: string, summary: string) => Promise<boolean>;
  /** Shows the user questions, or asks for a secret, and waits; null if they skip it or the reply stops. */
  ask: (toolCallId: string, request: { kind: "questions"; questions: Question[] } | { kind: "env"; name: string; reason: string }) => Promise<RequestAnswer>;
  /** The project's environment variables, which the user gave its agents; none outside a project. */
  env: EnvAccess | null;
  /** Tools the model's provider defines, which the chat's tools are made with. */
  native: NativeTools;
  /** The plugins' tools for this reply (their MCP servers'), each asking the user first unless it's allowed. */
  plugins: ToolSet;
  /** Tells the user (with a notification, if they're in another app) that this chat waits on them for `what`. */
  notify: (what: string) => void;
  /** The project's instructions (its AGENTS.md and CLAUDE.md), for the system prompt. */
  instructions: string | null;
  /** A task's chat's branches; null in a branch's chat, and outside a project's worktree. */
  branches: BranchAccess | null;
  /** The chat is a spec (spec mode): the user doesn't read the reply's text, only what its tools show them under each item. */
  spec: boolean;
  /** Chat mode: the Markdown file the user writes the spec in, in their own editor; null in spec mode. */
  specFile: string | null;
  /** The numbers of the spec's items, as the chat has them now. */
  items: () => Promise<number[]>;
  /** The spec's items as the user sees them now: with what this reply's done to them so far. */
  specItems: () => Promise<Item[]>;
  /** The worktree's test suites and how each went, as the reply began, which the user sees in the chat's Tests tab; null with no worktree. */
  tests: Tests | null;
  /** A task's reviewer's reply (main/reviews.ts): it only reads the task's worktree (its cwd), and ends with its verdict; null for any other. */
  review: ReviewAccess | null;
}

/** What a reviewer reviews with: the task's worktree, its own instructions, the task's spec, and where its verdict goes. */
export interface ReviewAccess {
  cwd: string;
  instructions: string;
  spec: string;
  record: (verdict: { pass: boolean; summary: string; critique?: string }) => Promise<void>;
}

/** Tools a provider defines and its models are trained on. */
export interface NativeTools {
  /** Anthropic's text editor, for reading and changing files: a Claude model's, given how to run it. */
  textEditor?: typeof anthropic.tools.textEditor_20250728;
  /** The provider's web search, run on its servers. */
  webSearch?: Tool;
}

/** A project's environment variables, as tools may use them. */
export interface EnvAccess {
  names: () => Promise<string[]>;
  values: () => Promise<Record<string, string>>;
  set: (name: string, value: string) => Promise<void>;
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
