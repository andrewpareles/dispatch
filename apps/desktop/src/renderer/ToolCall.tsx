import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import {
  Bot,
  Camera,
  ChevronRight,
  FilePen,
  FileText,
  Globe,
  ListTodo,
  LoaderCircle,
  MessagesSquare,
  MousePointerClick,
  ScrollText,
  Search,
  SquareTerminal,
  Timer,
  Type,
  type LucideIcon,
} from "lucide-react";
import { Collapsible } from "radix-ui";
import type { Approval } from "../shared/types";
import "./ToolCall.css";

export type Part = ToolUIPart | DynamicToolUIPart;
type Input = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** What a run of calls of each kind did, once or `n` times. */
const did = {
  command: (n: number) => (n === 1 ? "ran a command" : `ran ${n} commands`),
  read: (n: number) => (n === 1 ? "read a file" : `read ${n} files`),
  edit: (n: number) => (n === 1 ? "edited a file" : `edited ${n} files`),
  search: (n: number) => (n === 1 ? "searched the code" : `searched the code ${n} times`),
  web: (n: number) => (n === 1 ? "looked something up online" : `looked things up online ${n} times`),
  browser: () => "used the browser",
  terminal: () => "read the terminal",
  agent: (n: number) => (n === 1 ? "ran a subagent" : `ran ${n} subagents`),
  chat: () => "looked at other chats",
  task: (n: number) => (n === 1 ? "checked a task" : `checked ${n} tasks`),
  plan: () => "updated the plan",
  other: (n: number) => (n === 1 ? "used a tool" : `used ${n} tools`),
};
type Kind = keyof typeof did;

// What a call is given, under the names the app's and other agents' tools use.
const file = (i: Input) =>
  str(i.path ?? i.file_path ?? i.filePath ?? i.targetFile ?? i.target_file ?? i.relativeWorkspacePath ?? i.targetDirectory ?? i.target_directory);
const command = (i: Input) => (Array.isArray(i.command) ? str(i.command.at(-1)) : str(i.command ?? i.cmd));
const pattern = (i: Input) => str(i.pattern ?? i.query ?? i.globPattern ?? i.glob_pattern);

const run = (i: Input): [LucideIcon, string] => [SquareTerminal, `Run ${command(i)}`];
const read = (i: Input): [LucideIcon, string] => [FileText, `Read ${file(i)}`];
const write = (i: Input): [LucideIcon, string] => [FilePen, `Write ${file(i)}`];
const edit = (i: Input): [LucideIcon, string] => [FilePen, `Edit ${file(i)}`];
const findFiles = (i: Input): [LucideIcon, string] => [Search, `Find files ${pattern(i)}`];
const searchFor = (i: Input): [LucideIcon, string] => [Search, `Search for ${pattern(i)}`];
const subagent = (i: Input): [LucideIcon, string] => [Bot, `Subagent: ${str(i.description ?? i.task_name)}`];
const todos = (): [LucideIcon, string] => [ListTodo, "Update the to-do list"];

/** Each tool's kind, and an icon and a short line saying what a call does. */
const tools: Record<string, [Kind, (input: Input) => [LucideIcon, string]]> = {
  bash: ["command", (i) => [SquareTerminal, `${i.run_in_background ? "Start " : "Run "}${command(i)}`]],
  read_file: ["read", read],
  write_file: ["edit", write],
  edit_file: ["edit", edit],
  glob: ["search", findFiles],
  grep: ["search", searchFor],
  task_output: ["task", (i) => [Timer, `Check ${str(i.id)}`]],
  task_stop: ["task", (i) => [Timer, `Stop ${str(i.id)}`]],
  run_in_terminal: ["command", (i) => [SquareTerminal, `In the terminal: ${command(i)}`]],
  read_terminal: ["terminal", () => [SquareTerminal, "Read the terminal"]],
  browser_navigate: ["browser", (i) => [Globe, `Open ${str(i.url)}`]],
  browser_snapshot: ["browser", () => [Globe, "Read the page"]],
  browser_click: ["browser", (i) => [MousePointerClick, `Click ${str(i.ref)}`]],
  browser_type: ["browser", (i) => [Type, `Type into ${str(i.ref)}`]],
  browser_screenshot: ["browser", () => [Camera, "Take a screenshot"]],
  browser_console: ["browser", () => [ScrollText, "Read the console"]],
  list_chats: ["chat", (i) => [MessagesSquare, i.query ? `Look for chats about ${str(i.query)}` : "List chats"]],
  read_chat: ["chat", () => [MessagesSquare, "Read a chat"]],
  agent: ["agent", subagent],
  // Claude Code's
  Bash: ["command", run],
  Read: ["read", read],
  Write: ["edit", write],
  Edit: ["edit", edit],
  MultiEdit: ["edit", edit],
  Glob: ["search", findFiles],
  Grep: ["search", searchFor],
  WebFetch: ["web", (i) => [Globe, `Open ${str(i.url)}`]],
  WebSearch: ["web", (i) => [Globe, `Search the web for ${str(i.query)}`]],
  Task: ["agent", subagent],
  Agent: ["agent", subagent],
  TodoWrite: ["plan", todos],
  // Codex's
  exec_command: ["command", run],
  shell: ["command", run],
  shell_command: ["command", run],
  // Codex's gives a patch; Cursor's, the file.
  apply_patch: ["edit", (i) => [FilePen, `Edit ${[...str(i.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]).join(", ") || file(i)}`]],
  exec: ["command", () => [SquareTerminal, "Run code"]],
  update_plan: ["plan", () => [ListTodo, "Update the plan"]],
  spawn_agent: ["agent", subagent],
  // OpenCode's
  read: ["read", read],
  write: ["edit", write],
  edit: ["edit", edit],
  list: ["search", (i) => [Search, `List ${file(i)}`]],
  webfetch: ["web", (i) => [Globe, `Open ${str(i.url)}`]],
  task: ["agent", subagent],
  todowrite: ["plan", todos],
  // Cursor's
  read_file_v2: ["read", read],
  run_terminal_cmd: ["command", run],
  run_terminal_command_v2: ["command", run],
  edit_file_v2: ["edit", edit],
  search_replace: ["edit", edit],
  delete_file: ["edit", (i) => [FilePen, `Delete ${file(i)}`]],
  rg: ["search", searchFor],
  ripgrep_raw_search: ["search", searchFor],
  grep_search: ["search", searchFor],
  codebase_search: ["search", searchFor],
  semantic_search_full: ["search", searchFor],
  file_search: ["search", findFiles],
  glob_file_search: ["search", findFiles],
  list_dir: ["search", (i) => [Search, `List ${file(i)}`]],
  list_dir_v2: ["search", (i) => [Search, `List ${file(i)}`]],
  read_lints: ["other", () => [ScrollText, "Check for errors"]],
  web_search: ["web", (i) => [Globe, `Search the web for ${str(i.searchTerm ?? i.search_term ?? i.query)}`]],
  web_fetch: ["web", (i) => [Globe, `Open ${str(i.url)}`]],
  task_v2: ["agent", subagent],
  todo_write: ["plan", todos],
};

/** Its icon and line: from the table, else in the agent's own words (`title`), else the tool's name. */
export const describeCall = (part: Part): [LucideIcon, string] =>
  tools[getToolName(part)]?.[1]((part.input ?? {}) as Input) ?? [Bot, part.title || getToolName(part)];
const running = (part: Part) => part.state === "input-streaming" || part.state === "input-available";

/** What a run of tool calls did, by kind, in the order first done: "Ran 2 commands, read a file". */
function summarize(calls: Part[]): string {
  const counts = new Map<Kind, number>();
  for (const call of calls) {
    const kind = tools[getToolName(call)]?.[0] ?? "other";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const text = [...counts].map(([kind, n]) => did[kind](n)).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface ToolGroupProps {
  /** Tool calls in a row in a reply, with no text between them. */
  calls: Part[];
  /** Tool calls waiting for the user, by id. */
  waiting?: ReadonlyMap<string, Approval>;
  onAnswer(id: string, allowed: boolean): void;
}

/**
 * Tool calls in a row, as one quiet line saying what they did (a single call says what it
 * does); opened, a line per call. A call waiting for the user shows on its own either way.
 */
export function ToolGroup({ calls, waiting, onAnswer }: ToolGroupProps) {
  const done = calls.filter((call) => !waiting?.has(call.toolCallId));
  const asking = calls.filter((call) => waiting?.has(call.toolCallId));
  const [Icon] = done.length > 0 ? describeCall(done[0]) : [Bot];
  return (
    <>
      {done.length === 1 ? (
        <ToolCall part={done[0]} onAnswer={onAnswer} />
      ) : (
        done.length > 1 && (
          <Collapsible.Root className="tool-group">
            <Collapsible.Trigger className="tool-group-head">
              {done.some(running) ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
              <span className="tool-group-title">{summarize(done)}</span>
              <ChevronRight size={12} className="tool-call-chevron" />
            </Collapsible.Trigger>
            <Collapsible.Content className="tool-group-body">
              {done.map((call) => (
                <ToolCall key={call.toolCallId} part={call} onAnswer={onAnswer} />
              ))}
            </Collapsible.Content>
          </Collapsible.Root>
        )
      )}
      {asking.map((call) => (
        <ToolCall key={call.toolCallId} part={call} approval={waiting?.get(call.toolCallId)} onAnswer={onAnswer} />
      ))}
    </>
  );
}

interface ToolCallProps {
  part: Part;
  /** Set while the call waits for the user. */
  approval?: Approval;
  onAnswer(id: string, allowed: boolean): void;
}

/** One tool call: a quiet line saying what it does, opening to its input and result. A card while it waits for the user. */
export function ToolCall({ part, approval, onAnswer }: ToolCallProps) {
  const [Icon, title] = describeCall(part);
  return (
    <Collapsible.Root className={clsx("tool-call", approval && "asking", part.state === "output-error" && "failed")}>
      <Collapsible.Trigger className="tool-call-head">
        {running(part) && !approval ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
        <span className="tool-call-title">{title}</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      {approval && <ApprovalButtons approval={approval} onAnswer={onAnswer} />}
      <Collapsible.Content className="tool-call-body">
        <pre>{JSON.stringify(part.input ?? {}, null, 2)}</pre>
        {part.state === "output-available" && <Output output={part.output} />}
        {part.state === "output-error" && <pre className="error">{part.errorText}</pre>}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** For a tool call that isn't in the reply shown, e.g. a subagent's. */
export function ApprovalCard({ approval, onAnswer }: { approval: Approval; onAnswer(id: string, allowed: boolean): void }) {
  const [Icon, title] = tools[approval.tool]?.[1]({}) ?? [Bot, approval.tool];
  return (
    <div className="tool-call asking">
      <div className="tool-call-head">
        <Icon size={13} />
        <span className="tool-call-title">{approval.summary}</span>
      </div>
      <ApprovalButtons approval={approval} onAnswer={onAnswer} label={`A subagent wants to ${title.toLowerCase()}:`} />
    </div>
  );
}

function ApprovalButtons({
  approval,
  onAnswer,
  label = "Allow this?",
}: {
  approval: Approval;
  onAnswer(id: string, allowed: boolean): void;
  label?: string;
}) {
  return (
    <div className="approval">
      <span className="approval-label">{label}</span>
      <button type="button" className="button primary" onClick={() => onAnswer(approval.id, true)}>
        Allow
      </button>
      <button type="button" className="button" onClick={() => onAnswer(approval.id, false)}>
        Deny
      </button>
    </div>
  );
}

function Output({ output }: { output: unknown }) {
  const o = (output ?? {}) as Record<string, unknown>;
  if (typeof o.image === "string") {
    return <img className="tool-call-image" alt="Screenshot" src={`data:${str(o.mediaType) || "image/png"};base64,${o.image}`} />;
  }
  // The text people want to see first, where a tool has one.
  const text = [o.output, o.content, o.screen, o.report, o.matches, o.transcript].find((v) => typeof v === "string");
  const rest = text === undefined ? output : Object.fromEntries(Object.entries(o).filter(([, v]) => v !== text));
  return (
    <>
      {text !== undefined && <pre>{text as string}</pre>}
      {rest !== undefined && Object.keys(rest as object).length > 0 && <pre>{JSON.stringify(rest, null, 2).slice(0, 6000)}</pre>}
    </>
  );
}
