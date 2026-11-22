import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import {
  Bot,
  Camera,
  Check,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  FilePen,
  FileText,
  GitBranch,
  Globe,
  Hourglass,
  KeyRound,
  ListTodo,
  LoaderCircle,
  MessageCircleQuestion,
  MessagesSquare,
  MousePointerClick,
  ScrollText,
  Search,
  SquareTerminal,
  Timer,
  Type,
  type LucideIcon,
} from "lucide-react";
import { Checkbox, Collapsible, RadioGroup } from "radix-ui";
import { useState, type ReactNode } from "react";
import type { Question, RequestAnswer, UserRequest } from "../shared/types";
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
  branch: (n: number) => (n === 1 ? "started a branch" : `started ${n} branches`),
  branches: () => "checked on the branches",
  waitBranches: () => "waited for the branches",
  messageBranch: (n: number) => (n === 1 ? "messaged a branch" : `messaged ${n} branches`),
  chat: () => "looked at other chats",
  task: (n: number) => (n === 1 ? "checked a task" : `checked ${n} tasks`),
  plan: () => "updated the plan",
  ask: (n: number) => (n === 1 ? "asked you something" : `asked you ${n} things`),
  wait: () => "is waiting for you",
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
/** The steps of a checklist an agent keeps (todo_write, Claude Code's TodoWrite, OpenCode's todowrite). */
export const todosOf = (i: Input): { content: string; status: string }[] =>
  (Array.isArray(i.todos) ? (i.todos as Input[]) : []).map((t) => ({ content: str(t.content), status: str(t.status) }));
const todos = (i: Input): [LucideIcon, string] => {
  const steps = todosOf(i);
  return [ListTodo, `Plan · ${steps.filter((t) => t.status === "completed").length} of ${steps.length} done`];
};
/** Tools whose calls are checklists, shown as such. */
export const TODO_TOOLS = new Set(["todo_write", "TodoWrite", "todowrite"]);
/** ask_user's first question, and how many more. */
const asked = (i: Input) => {
  const questions = Array.isArray(i.questions) ? (i.questions as Input[]) : [];
  const first = str(questions[0]?.question) || "Asked you something";
  return questions.length > 1 ? `${first} (+${questions.length - 1} more)` : first;
};

/** Each tool's kind (or, for one that does several things, how to tell it from a call), and an icon and a short line saying what a call does. */
const tools: Record<string, [Kind | ((input: Input) => Kind), (input: Input) => [LucideIcon, string]]> = {
  bash: ["command", (i) => [SquareTerminal, `${i.run_in_background ? "Start " : "Run "}${command(i)}`]],
  read_file: ["read", read],
  write_file: ["edit", write],
  edit_file: ["edit", edit],
  // Anthropic's text editor: view, create, str_replace or insert.
  str_replace_based_edit_tool: [(i) => (i.command === "view" ? "read" : "edit"), (i) => (i.command === "view" ? read(i) : i.command === "create" ? write(i) : edit(i))],
  glob: ["search", findFiles],
  grep: ["search", searchFor],
  task_output: ["task", (i) => [Timer, `Check ${str(i.id)}`]],
  task_stop: ["task", (i) => [Timer, `Stop ${str(i.id)}`]],
  run_in_terminal: ["command", (i) => [SquareTerminal, `In the terminal: ${command(i)}`]],
  read_terminal: ["terminal", () => [SquareTerminal, "Read the terminal"]],
  browser_open: ["browser", (i) => [Globe, `Open ${str(i.url)} in a new tab`]],
  browser_navigate: ["browser", (i) => [Globe, `Go to ${str(i.url)}`]],
  browser_tabs: ["browser", () => [Globe, "List the browser tabs"]],
  browser_snapshot: ["browser", () => [Globe, "Read the page"]],
  browser_click: ["browser", (i) => [MousePointerClick, `Click ${str(i.ref)}`]],
  browser_type: ["browser", (i) => [Type, `Type into ${str(i.ref)}`]],
  browser_screenshot: ["browser", () => [Camera, "Take a screenshot"]],
  browser_console: ["browser", () => [ScrollText, "Read the console"]],
  list_chats: ["chat", (i) => [MessagesSquare, i.query ? `Look for chats about ${str(i.query)}` : "List chats"]],
  read_chat: ["chat", () => [MessagesSquare, "Read a chat"]],
  agent: ["agent", subagent],
  // A task's: each branch a worktree with an agent of its own.
  start_branch: ["branch", (i) => [GitBranch, `Branch: ${str(i.title)}`]],
  list_branches: ["branches", () => [GitBranch, "Check on the branches"]],
  wait_for_branches: ["waitBranches", () => [Hourglass, "Wait for the branches"]],
  message_branch: ["messageBranch", (i) => [MessagesSquare, `Message ${str(i.branch)}`]],
  wait_for_user: ["wait", (i) => [Hourglass, `Waiting for you: ${str(i.awaiting)}`]],
  ask_user: ["ask", (i) => [MessageCircleQuestion, asked(i)]],
  request_env_var: ["ask", (i) => [KeyRound, `Asked for ${str(i.name)}`]],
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
  // Cursor's, and this app's: the provider's search (OpenAI's names no query), and reading a page.
  web_search: ["web", (i) => [Search, `Search the web${pattern(i) || i.searchTerm || i.search_term ? ` for ${str(i.searchTerm ?? i.search_term) || pattern(i)}` : ""}`]],
  web_fetch: ["web", (i) => [Globe, `Read ${str(i.url)}`]],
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
    const kindOf = tools[getToolName(call)]?.[0] ?? "other";
    const kind = typeof kindOf === "function" ? kindOf((call.input ?? {}) as Input) : kindOf;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const text = [...counts].map(([kind, n]) => did[kind](n)).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface ToolGroupProps {
  /** Tool calls in a row in a reply, with no text between them. */
  calls: Part[];
  /** Tool calls waiting for the user, by id. */
  waiting?: ReadonlyMap<string, UserRequest>;
  onAnswer(id: string, answer: RequestAnswer): void;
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
        <ToolCall key={call.toolCallId} part={call} request={waiting?.get(call.toolCallId)} onAnswer={onAnswer} />
      ))}
    </>
  );
}

interface ToolCallProps {
  part: Part;
  /** Set while the call waits for the user. */
  request?: UserRequest;
  onAnswer(id: string, answer: RequestAnswer): void;
}

/** One tool call: a quiet line saying what it does, opening to its input and result. A card while it waits for the user. */
export function ToolCall({ part, request, onAnswer }: ToolCallProps) {
  const [Icon, title] = describeCall(part);
  return (
    <Collapsible.Root className={clsx("tool-call", request && "asking", part.state === "output-error" && "failed")}>
      <Collapsible.Trigger className="tool-call-head">
        {running(part) && !request ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
        <span className="tool-call-title">{title}</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      {request && <Answer request={request} onAnswer={onAnswer} />}
      <Collapsible.Content className="tool-call-body">
        <pre>{JSON.stringify(part.input ?? {}, null, 2)}</pre>
        {part.state === "output-available" && <Output output={part.output} />}
        {part.state === "output-error" && <pre className="error">{part.errorText}</pre>}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** For a tool call that isn't in the reply shown: a subagent's approval. */
export function RequestCard({ request, onAnswer }: { request: UserRequest; onAnswer(id: string, answer: RequestAnswer): void }) {
  if (request.kind !== "approval") return null;
  const [Icon, title] = tools[request.tool]?.[1]({}) ?? [Bot, request.tool];
  return (
    <div className="tool-call asking">
      <div className="tool-call-head">
        <Icon size={13} />
        <span className="tool-call-title">{request.summary}</span>
      </div>
      <Answer request={request} onAnswer={onAnswer} label={`A subagent wants to ${title.toLowerCase()}:`} />
    </div>
  );
}

/** What the user answers a waiting tool call with: Allow or Deny, the questions' answers, or the secret. */
function Answer({ request, onAnswer, label }: { request: UserRequest; onAnswer(id: string, answer: RequestAnswer): void; label?: string }) {
  if (request.kind === "questions") return <Questions questions={request.questions} onAnswer={(answer) => onAnswer(request.id, answer)} />;
  if (request.kind === "env") return <Secret name={request.name} reason={request.reason} onAnswer={(answer) => onAnswer(request.id, answer)} />;
  return (
    <div className="approval">
      <span className="approval-label">{label ?? "Allow this?"}</span>
      <button type="button" className="button primary" onClick={() => onAnswer(request.id, true)}>
        Allow
      </button>
      <button type="button" className="button" onClick={() => onAnswer(request.id, false)}>
        Deny
      </button>
    </div>
  );
}

/**
 * Each question with its options (one, or several for multiSelect), and a box to type an
 * answer of one's own: for a single choice it stands in for the option picked.
 */
function Questions({ questions, onAnswer }: { questions: Question[]; onAnswer(answer: RequestAnswer): void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const answerTo = (q: Question) => [...(picked[q.question] ?? []), ...(typed[q.question]?.trim() ? [typed[q.question].trim()] : [])].join(", ");
  const ready = questions.every((q) => answerTo(q));
  const pick = (q: Question, labels: string[]) => setPicked((all) => ({ ...all, [q.question]: labels }));
  return (
    <form
      className="questions"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onAnswer(Object.fromEntries(questions.map((q) => [q.question, answerTo(q)])));
      }}
    >
      {questions.map((q) => {
        const chosen = picked[q.question] ?? [];
        const option = (o: Question["options"][number], control: ReactNode) => (
          <label key={o.label} className="question-option">
            {control}
            <span className="question-option-text">
              <span className="question-option-label">{o.label}</span>
              {o.description && <span className="question-option-description">{o.description}</span>}
            </span>
          </label>
        );
        return (
          <div key={q.question} className="question" role="group" aria-label={q.question}>
            <p className="question-text">
              <span className="question-header">{q.header}</span>
              <span>{q.question}</span>
            </p>
            {q.multiSelect ? (
              <div className="question-options">
                {q.options.map((o) =>
                  option(
                    o,
                    <Checkbox.Root
                      className="checkbox"
                      checked={chosen.includes(o.label)}
                      onCheckedChange={(on) => pick(q, on === true ? [...chosen, o.label] : chosen.filter((l) => l !== o.label))}
                    >
                      <Checkbox.Indicator>
                        <Check size={11} strokeWidth={3} />
                      </Checkbox.Indicator>
                    </Checkbox.Root>,
                  ),
                )}
              </div>
            ) : (
              <RadioGroup.Root
                className="question-options"
                aria-label={q.question}
                value={chosen[0] ?? ""}
                onValueChange={(label) => {
                  pick(q, [label]);
                  setTyped((all) => ({ ...all, [q.question]: "" }));
                }}
              >
                {q.options.map((o) =>
                  option(
                    o,
                    <RadioGroup.Item className="radio" value={o.label}>
                      <RadioGroup.Indicator className="radio-dot" />
                    </RadioGroup.Item>,
                  ),
                )}
              </RadioGroup.Root>
            )}
            <input
              className="question-other"
              aria-label={`Your own answer to: ${q.question}`}
              placeholder="Something else…"
              value={typed[q.question] ?? ""}
              onChange={(e) => {
                const text = e.target.value;
                setTyped((all) => ({ ...all, [q.question]: text }));
                if (!q.multiSelect && text.trim()) pick(q, []);
              }}
            />
          </div>
        );
      })}
      <div className="request-buttons">
        <button type="submit" className="button primary" disabled={!ready}>
          Submit
        </button>
        <button type="button" className="button" onClick={() => onAnswer(null)}>
          Skip
        </button>
      </div>
    </form>
  );
}

/** A secret typed into a hidden field; it goes to the main process only, which keeps it encrypted. */
function Secret({ name, reason, onAnswer }: { name: string; reason: string; onAnswer(answer: RequestAnswer): void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="secret"
      onSubmit={(e) => {
        e.preventDefault();
        if (value) onAnswer({ value });
      }}
    >
      <p className="secret-reason">{reason}</p>
      <div className="secret-row">
        <input
          type="password"
          className="secret-input"
          aria-label={name}
          placeholder={name}
          value={value}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" className="button primary" disabled={!value}>
          Save
        </button>
        <button type="button" className="button" onClick={() => onAnswer(null)}>
          Skip
        </button>
      </div>
      <p className="secret-note">Kept encrypted on this computer. The agent’s commands get it; the agent never sees it.</p>
    </form>
  );
}

/**
 * A checklist an agent keeps: the chat's latest open, and earlier ones as a line saying how far
 * they'd got, which opens to them.
 */
export function TodoList({ part, latest }: { part: Part; latest: boolean }) {
  const [opened, setOpened] = useState<boolean | null>(null);
  const steps = todosOf((part.input ?? {}) as Input);
  const [, title] = todos((part.input ?? {}) as Input);
  return (
    <Collapsible.Root className="todo" open={opened ?? latest} onOpenChange={setOpened}>
      <Collapsible.Trigger className="tool-call-head">
        <ListTodo size={13} />
        <span className="tool-call-title">{title}</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Content>
        <ul className="todo-list">
          {steps.map((step, i) => {
            const Icon = step.status === "completed" ? CircleCheck : step.status === "in_progress" ? CircleDot : step.status === "cancelled" ? CircleX : Circle;
            return (
              <li key={i} className={clsx("todo-step", step.status)}>
                <Icon size={14} />
                <span>{step.content}</span>
              </li>
            );
          })}
        </ul>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

function Output({ output }: { output: unknown }) {
  if (typeof output === "string") return <pre>{output}</pre>;
  const o = (output ?? {}) as Record<string, unknown>;
  // A file the agent read as itself: an image shows; a PDF, by its name.
  if (typeof o.data === "string" && typeof o.mediaType === "string") {
    return o.mediaType.startsWith("image/") ? (
      <img className="tool-call-image" alt={str(o.path) || "Image"} src={`data:${o.mediaType};base64,${o.data}`} />
    ) : (
      <pre>{`${str(o.path ?? o.url)} (${o.mediaType})`}</pre>
    );
  }
  // Web search results: links to them.
  const results = Array.isArray(output) ? output : Array.isArray(o.sources) ? o.sources : null;
  if (results?.length && results.every((r) => typeof (r as Input | null)?.url === "string")) {
    return (
      <ul className="tool-call-links">
        {(results as Input[]).map((r, i) => (
          <li key={i}>
            <a href={str(r.url)} target="_blank" rel="noreferrer">
              {str(r.title) || str(r.url)}
            </a>
          </li>
        ))}
      </ul>
    );
  }
  if (o.answers && typeof o.answers === "object") {
    return (
      <dl className="tool-call-answers">
        {Object.entries(o.answers as Record<string, unknown>).map(([question, answer]) => (
          <div key={question}>
            <dt>{question}</dt>
            <dd>{str(answer)}</dd>
          </div>
        ))}
      </dl>
    );
  }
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
