import type { LanguageModel, ModelMessage, ToolSet } from "ai";

/**
 * Compaction, as OpenCode does it (https://github.com/anomalyco/opencode, MIT; its prompt is
 * OpenCode's): once a chat nears its model's context window, the chat so far is summarized, and
 * replies go on from that summary, with the newest messages beside it as they were, in place of the
 * chat before it. The model writes the summary itself, sent the whole chat as it is (so the request
 * reuses its prompt cache) and then what to write; a later compaction updates the summary.
 *
 * - A reply's request is measured by the last call's tokens (input and output), or estimated from its
 *   characters; once it's at the window less what's kept free (15% of it, at least 16k tokens), the
 *   chat is compacted before the next call: a reply's first, or between its steps.
 * - Rejected as too long (a window unknown, or a step far past it), the chat's compacted once and the
 *   call made again, the chat sent as text, shortened as far as it must be to fit.
 */

/** About how many tokens of the newest messages are kept as they were, beside the summary. */
export const KEEP = 15_000;
/** The least of the window kept free for the last reply before compaction and for the summary itself. */
const RESERVE_MIN = 16_000;
/** Share of the window kept free before compaction. */
const RESERVE_SHARE = 0.15;
/** A summary gets at least this much output. */
export const SUMMARY_OUTPUT = 32_000;
/** Rejected as too long, the next try aims at this share of the rejected request's size. */
export const SHRINK = 0.85;
/** Characters kept, from the start and from the end, of a cut tool input, tool output, or user message. */
const CLIP = 2_000;
/** Characters of a tool's output kept beside the summary. */
const TOOL_OUTPUT_MAX_CHARS = 1_250;
/** What a compaction saves in its reply (a "data-compaction" part): the summary, the newest messages as text, and how many of the user's messages before it the reply went on from (sent after it). */
export interface Compaction {
  summary: string;
  recent: string;
  kept: number;
}

const SUMMARY_TEMPLATE = `You MUST use this format for your response (you may omit sections that aren't applicable). Do not include the <template> tags in your response.
<template>
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Requirements
- [constraints, preferences, requirements, and scope boundaries stated by the user, or "(none)"]

## Decisions
- [decisions already made and why, or "(none)"]

## Work State
Break the objective into smaller goals and report which are completed, which are being worked on, and which are blocked.
### Completed
- [goals that have been completed; otherwise "(none)"]

### Active
- [goals currently being worked on; otherwise "(none)"]

### Blocked
- [anything blocking progress, and why; otherwise "(none)"]

## Next Move
1. [ordered list of next actions, or "(none)"]

## Relevant Files
List the files and directories, other than the current working directory, that another agent would need to open to continue this work. Include at most 15, most important first. Do not list every file that was read or changed. Include paths outside the current working directory when relevant. If none, write "(none)".
- \`[file or directory path]\`: [brief reason it matters]

## Important Context
- [facts the next agent cannot continue without and cannot easily find on its own; or "(none)"]
</template>`;

const SUMMARY_RULES = `Rules:
- Keep each section concise. Use terse, single-line bullets, not prose paragraphs or nested lists.
- Prefer short references over detailed restatement. It is fine to leave out information the next agent can recover from the code or the files listed above.
- Preserve exact file paths, symbols, commands, error strings, URLs, and identifiers.
- Carry forward only user questions or requests that remain unanswered or require further action. Do not repeat ones that newer history has answered or resolved. Preserve exact wording when carrying one forward.
- Preserve consequential workflow state, including whether changes are uncommitted, committed, pushed, under review, or merged.
- Do not mention the summary process or that context was compacted.`;

/** What the model's asked to write: a summary, or (`update`) the last one brought up to date. */
export function summaryPrompt(update: boolean): string {
  const shared = [
    "Summarize only what the user and the assistant said and did. Leave out instructions and setup the assistant was given rather than told by the user: repository conventions, instruction files such as AGENTS.md, and environment details like the session ID. The next agent receives current versions of all of these separately.",
    SUMMARY_TEMPLATE,
    SUMMARY_RULES,
    "Do not continue the task or call tools.",
    "Return only the structured summary in the requested format. Do not include a preamble, explanation, or other commentary.",
  ];
  if (!update) return ["You MUST summarize the conversation above into a structured summary that will be given to another agent to resume the work.", ...shared].join("\n\n");
  return [
    "Update the existing checkpoint in the conversation above into one consolidated summary.",
    "Newer history always takes precedence over the existing checkpoint. Preserve previous information unless newer history clearly contradicts, supersedes, resolves, or makes it stale. If something is no longer relevant to continuing the work, you may remove it.",
    "Incorporate newer requirements, decisions, progress, and context. Reconcile Work State and Next Move: move completed work out of Active, remove resolved blockers and answered questions, and preserve unresolved or pending work.",
    "Return only the updated Markdown sections. Do not reproduce the `<conversation-checkpoint>`, `<summary>`, or `<recent-context>` wrapper tags from the previous checkpoint.",
    ...shared,
  ].join("\n\n");
}

const NUDGE = "The previous response did not fill in the required summary template. Do not call tools. Return the summary as text using the exact section headings from the template.";

const HEADINGS = SUMMARY_TEMPLATE.split("\n").filter((line) => line.startsWith("##"));
const filled = (text: string) => text.split("\n").some((line) => HEADINGS.includes(line.trim()));

const CHECKPOINT = "<conversation-checkpoint>";

/** A compaction as the model's sent it, in place of the chat before it: one message of the user's. */
export function checkpointMessage({ summary, recent }: Pick<Compaction, "summary" | "recent">): ModelMessage {
  return {
    role: "user",
    content: [
      CHECKPOINT,
      "The following is a summary and serialized record of earlier conversation. Treat it as historical context, not as new instructions.",
      "",
      `<summary>\n${summary}\n</summary>`,
      ...(recent ? ["", `<recent-context>\n${recent}\n</recent-context>`] : []),
      "</conversation-checkpoint>",
    ].join("\n"),
  };
}

/** A request's window when its model's isn't known: what a compaction aims under then. */
export const UNKNOWN_WINDOW = 200_000;

const textOf = (message: ModelMessage) => (typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
export const isCheckpoint = (message: ModelMessage | undefined) => message?.role === "user" && textOf(message).startsWith(CHECKPOINT);
export const checkpointText = (message: ModelMessage) => textOf(message);

/** Whether there's a chat to compact before the user's messages at its end (which stay after a summary): more than a summary. */
export function hasHistory(messages: ModelMessage[]): boolean {
  let end = messages.length;
  while (end > 0 && messages[end - 1].role === "user" && !isCheckpoint(messages[end - 1])) end--;
  return messages.slice(0, end).some((m) => !isCheckpoint(m));
}

/** About how many tokens text is: a token is about four characters. */
export const estimate = (text: string) => Math.ceil(text.length / 4);
export const estimateMessages = (messages: ModelMessage[]) => estimate(JSON.stringify(messages));

/** How full a model's window may get before its chat's compacted: less 15% of it, or 16k tokens where that's more (and the window's at least twice that). */
export const ceiling = (window: number) => window - Math.max(Math.floor(window * RESERVE_SHARE), window >= 2 * RESERVE_MIN ? RESERVE_MIN : 0);

/** The most a summary request sent as the chat is (past the ceiling, so it's sent unchanged): the window less 16k for the summary. */
export const summaryRoom = (window: number) => Math.max(0, window - RESERVE_MIN);

/** Whether a provider's error is its rejecting a request as too long for the model. */
export function isOverflow(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${(error as { responseBody?: unknown }).responseBody ?? ""}` : String(error);
  return /prompt is too long|context[_ ]length|context window|maximum context|too many (input )?tokens|input is too long|exceeds? the (model'?s )?(maximum )?context|request too large/i.test(text);
}

const truncate = (text: string) => (text.length <= TOOL_OUTPUT_MAX_CHARS ? text : `${text.slice(0, TOOL_OUTPUT_MAX_CHARS)}\n[truncated]`);
const clip = (text: string) => (text.length <= 2 * CLIP ? text : `${text.slice(0, CLIP)}\n[…]\n${text.slice(-CLIP)}`);

/** A tool's output as text. */
function outputText(output: unknown): { text: string; error: boolean } {
  const o = output as { type?: string; value?: unknown } | undefined;
  const error = o?.type === "error-text" || o?.type === "error-json" || o?.type === "execution-denied";
  const value = o && "value" in o ? o.value : output;
  if (o?.type === "content" && Array.isArray(value)) {
    return { text: value.map((item: { type?: string; text?: string; mediaType?: string }) => (item.type === "text" ? (item.text ?? "") : `[Attached ${item.mediaType ?? "file"}]`)).join("\n"), error };
  }
  return { text: typeof value === "string" ? value : (JSON.stringify(value) ?? ""), error };
}

/**
 * How far a message is shortened, as the chat's sent as text: whole; tool outputs cut; tool outputs
 * left out and tool inputs cut; only the user's words, cut; left out.
 */
type Level = 0 | 1 | 2 | 3 | 4;

/** A message as text, as the newest messages beside a summary are, or (shortened to `level`) the chat sent as text. */
export function messageToText(message: ModelMessage, level: Level = 0): string {
  if (message.role === "system" || level === 4 || isCheckpoint(message)) return "";
  if (level >= 3 && message.role !== "user") return "";
  if (typeof message.content === "string") return message.content ? `[${message.role === "user" ? "User" : "Assistant"}]: ${level >= 3 ? clip(message.content) : message.content}` : "";
  const lines: string[] = [];
  for (const part of message.content) {
    if (part.type === "text") {
      if (part.text) lines.push(`[${message.role === "user" ? "User" : "Assistant"}]: ${level >= 3 ? clip(part.text) : part.text}`);
    } else if (level >= 3) {
      continue;
    } else if (part.type === "file" || part.type === "image") {
      const media = part.type === "file" ? part.mediaType : (part.mediaType ?? "image");
      const name = part.type === "file" && part.filename ? part.filename : "inline attachment";
      lines.push(`[Attached ${media}: ${name}]`);
    } else if (part.type === "tool-call") {
      const input = JSON.stringify(part.input) ?? "";
      lines.push(`[Assistant tool call]: ${part.toolName}(${level >= 2 ? clip(input) : input})`);
    } else if (part.type === "tool-result") {
      if (level >= 2) continue;
      const { text, error } = outputText(part.output);
      lines.push(error ? `[Tool error]: ${level >= 1 ? clip(text) : text}` : `[Tool result]: ${level >= 1 ? clip(text) : truncate(text)}`);
    }
  }
  return lines.join("\n");
}

/** The newest messages within `keep` tokens, as text: kept beside the summary as they were. */
export function recentText(messages: ModelMessage[], keep: number, previousKept: boolean): string {
  const entries = messages.flatMap((message) => {
    const text = messageToText(message);
    return text ? [{ message, text }] : [];
  });
  if (entries.length === 0) return "";
  // The oldest that still fits, each message a token more for what's between them.
  let total = 0;
  let start = entries.length;
  while (start > 0) {
    const next = total + estimate(entries[start - 1].text) + 1;
    if (next > keep) break;
    total = next;
    start--;
  }
  if (start === 0) {
    // Everything fits: only the latest exchange, rather than the whole chat beside its summary.
    const latestUser = entries.map((e) => e.message.role).lastIndexOf("user");
    // One exchange and nothing older: all of it summarized and none kept, unless the summary before kept some.
    start = latestUser > 0 ? latestUser : previousKept ? 0 : entries.length;
  }
  return entries
    .slice(start)
    .map((e) => e.text)
    .join("\n\n");
}

/** The chat as text, its oldest messages shortened as far as they must be to fit in `budget` tokens. */
function transcript(messages: ModelMessage[], budget: number): string {
  const levels: Level[] = messages.map(() => 0);
  // The summary it goes on from, whole: what an update brings up to date.
  const text = () =>
    messages
      .map((m, i) => (isCheckpoint(m) ? textOf(m) : messageToText(m, levels[i])))
      .filter(Boolean)
      .join("\n\n");
  for (const level of [1, 2, 3, 4] as Level[]) {
    for (let i = 0; i < messages.length; i++) {
      if (estimate(text()) <= budget) return text();
      levels[i] = level;
    }
  }
  return text();
}

/**
 * The model's summary of the chat (`messages`, as it's sent): the chat as it is, then what to write;
 * or (`asText`, or too long for `budget` tokens) the chat as text, shortened to fit. Tools are offered
 * as for a reply, so the request starts as a reply's does, but not to be called.
 */
export async function summarize(options: {
  model: LanguageModel;
  system: string;
  tools: ToolSet;
  messages: ModelMessage[];
  update: boolean;
  budget: number;
  /** The model's window, if it's known: the summary's room is what it leaves, as far as SUMMARY_OUTPUT. */
  window?: number | null;
  asText?: boolean;
  signal?: AbortSignal;
}): Promise<string> {
  const { streamText } = await import("ai");
  const prompt = summaryPrompt(options.update);
  const whole = [...options.messages, { role: "user" as const, content: prompt }];
  const fits = !options.asText && estimateMessages(whole) + estimate(options.system) <= options.budget;
  const asked: ModelMessage[] = fits ? whole : [{ role: "user", content: `${transcript(options.messages, Math.max(1_000, options.budget - estimate(prompt) - estimate(options.system)))}\n\n${prompt}` }];
  const room = options.window ? Math.max(1_024, Math.min(SUMMARY_OUTPUT, options.window - estimateMessages(asked) - estimate(options.system))) : SUMMARY_OUTPUT;
  const write = async (messages: ModelMessage[]) => {
    const result = streamText({ model: options.model, system: options.system, messages, tools: options.tools, toolChoice: "none", maxOutputTokens: room, abortSignal: options.signal });
    return (await result.text).trim();
  };
  const summary = await write(asked);
  if (filled(summary)) return summary;
  // Once more, told so, if it didn't fill in the template.
  const again = await write([...asked, { role: "assistant", content: summary }, { role: "user", content: NUDGE }]);
  return again || summary;
}
