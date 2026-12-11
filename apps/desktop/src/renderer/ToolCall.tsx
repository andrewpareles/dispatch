import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import {
  Bot,
  Camera,
  Check,
  ChevronRight,
  Circle,
  CircleCheck,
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
  Shapes,
  SquareTerminal,
  Timer,
  Type,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { Checkbox, Collapsible, RadioGroup } from "radix-ui";
import { useState, type ReactNode } from "react";
import type { Question, RequestAnswer, UserRequest } from "../shared/types";
import { MenuOn, type MenuEntry } from "./RightClickMenu";
import "./ToolCall.css";

export type Part = ToolUIPart | DynamicToolUIPart;
type Input = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** On one line, and at most `max` characters: cut short with an ellipsis. */
const clip = (text: string, max = 40) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
/** A path's last part: a file's or a folder's name. */
const baseName = (path: string) => path.replace(/\/+$/, "").split("/").at(-1) || path;
/** A link's site: "example.com" for https://www.example.com/a/b. */
const site = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "") || clip(url);
  } catch {
    return clip(url);
  }
};

/** Words a command's program comes after: `sudo`, `time`, an `if`'s. */
const LEADING = new Set(["sudo", "env", "time", "nohup", "exec", "command", "builtin", "noglob", "if", "elif", "then", "else", "do", "while", "until", "!", "{"]);
/** What only sets up for a command's program, or tests for it: `cd`, `export`, `source`, `[`. */
const SETUP = new Set(["cd", "pushd", "popd", "export", "unset", "set", "source", ".", "for", "done", "fi", "esac", "}", "[", "[[", "true", "false", ":"]);

/** The program a command runs, by its name: "npm" for `cd app && FOO=1 npm test`. */
export function programOf(command: string): string {
  for (const step of command.split(/&&|\|\||[;|&\n]/)) {
    const words = step
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/^[("']+|[)"']+$/g, ""))
      .filter(Boolean);
    const word = words.find((w) => !LEADING.has(w) && !/^[A-Za-z_]\w*=/.test(w));
    if (word && !SETUP.has(word)) return clip(baseName(word), 30);
  }
  return clip(command, 30);
}

/** Each verb a step's line can start with, as asked for; then as it's under way, and once it's done. */
const VERBS = {
  Run: ["Running", "Ran"],
  Start: ["Starting", "Started"],
  Read: ["Reading", "Read"],
  Write: ["Writing", "Wrote"],
  Edit: ["Editing", "Edited"],
  Delete: ["Deleting", "Deleted"],
  "Search for": ["Searching for", "Searched for"],
  "Search the web": ["Searching the web", "Searched the web"],
  "Look for": ["Looking for", "Looked for"],
  List: ["Listing", "Listed"],
  Open: ["Opening", "Opened"],
  "Go to": ["Going to", "Went to"],
  Click: ["Clicking", "Clicked"],
  "Type into": ["Typing into", "Typed into"],
  Take: ["Taking", "Took"],
  Check: ["Checking", "Checked"],
  Stop: ["Stopping", "Stopped"],
  "Wait for": ["Waiting for", "Waited for"],
  Message: ["Messaging", "Messaged"],
  Update: ["Updating", "Updated"],
} as const;
type Verb = keyof typeof VERBS;

/**
 * What a call does, for its line: a verb, and what it does it to, short (a command's program, a
 * file's name, a link's site); `full`, all of it (the whole command, the path), for when the user's
 * asked to allow it. With no verb, `what` is the whole line.
 */
interface Step {
  icon: LucideIcon;
  verb?: Verb;
  what: string;
  full?: string;
}

const step = (icon: LucideIcon, verb: Verb, what: string, full?: string): Step => ({ icon, verb, what, full });
const named = (icon: LucideIcon, line: string): Step => ({ icon, what: clip(line, 60), full: line });

// What a call is given, under the names the app's and other agents' tools use.
const file = (i: Input) =>
  str(i.path ?? i.file_path ?? i.filePath ?? i.targetFile ?? i.target_file ?? i.relativeWorkspacePath ?? i.targetDirectory ?? i.target_directory);
const command = (i: Input) => (Array.isArray(i.command) ? str(i.command.at(-1)) : str(i.command ?? i.cmd));
const pattern = (i: Input) => str(i.pattern ?? i.query ?? i.globPattern ?? i.glob_pattern);

const run = (i: Input) => step(SquareTerminal, "Run", programOf(command(i)), command(i));
const read = (i: Input) => step(FileText, "Read", baseName(file(i)), file(i));
const write = (i: Input) => step(FilePen, "Write", baseName(file(i)), file(i));
const edit = (i: Input) => step(FilePen, "Edit", baseName(file(i)), file(i));
const remove = (i: Input) => step(FilePen, "Delete", baseName(file(i)), file(i));
const listDir = (i: Input) => step(Search, "List", baseName(file(i)), file(i));
const findFiles = (i: Input) => step(Search, "Look for", clip(pattern(i)), pattern(i));
const searchFor = (i: Input) => step(Search, "Search for", clip(pattern(i)), pattern(i));
const readPage = (i: Input) => step(Globe, "Read", site(str(i.url)), str(i.url));
const subagent = (i: Input) => named(Bot, `Subagent: ${str(i.description ?? i.task_name)}`);
/** The steps of a checklist an agent keeps (todo_write, Claude Code's TodoWrite, OpenCode's todowrite). */
export const todosOf = (i: Input): { content: string; status: string }[] =>
  (Array.isArray(i.todos) ? (i.todos as Input[]) : []).map((t) => ({ content: str(t.content), status: str(t.status) }));
const todos = (i: Input) => {
  const steps = todosOf(i);
  return named(ListTodo, `Plan · ${steps.filter((t) => t.status === "completed").length} of ${steps.length} done`);
};
/** Tools whose calls are checklists, shown as such. */
export const TODO_TOOLS = new Set(["todo_write", "TodoWrite", "todowrite"]);
/** ask_user_options' first question, and how many more. */
const firstQuestion = (i: Input) => {
  const questions = Array.isArray(i.questions) ? (i.questions as Input[]) : [];
  const first = str(questions[0]?.question) || "Asked you something";
  return questions.length > 1 ? `${first} (+${questions.length - 1} more)` : first;
};
const askOptions = (i: Input) => named(MessageCircleQuestion, firstQuestion(i));
const askText = (i: Input) => named(Hourglass, `Waiting for you: ${str(i.awaiting)}`);
const askSecret = (i: Input) => named(KeyRound, `Asked for ${str(i.name)}`);
const webSearch = (query: string) => (query ? step(Search, "Search the web", `for ${clip(query)}`, `for ${query}`) : step(Search, "Search the web", ""));

/** What each tool's calls do, from what they're given. */
const tools: Record<string, (input: Input) => Step> = {
  bash: (i) => ({ ...run(i), verb: i.run_in_background ? "Start" : "Run" }),
  read_file: read,
  write_file: write,
  edit_file: edit,
  // Anthropic's text editor: view, create, str_replace or insert.
  str_replace_based_edit_tool: (i) => (i.command === "view" ? read(i) : i.command === "create" ? write(i) : edit(i)),
  glob: findFiles,
  grep: searchFor,
  task_output: (i) => step(Timer, "Check", clip(str(i.id), 30), str(i.id)),
  task_stop: (i) => step(Timer, "Stop", clip(str(i.id), 30), str(i.id)),
  run_in_terminal: (i) => step(SquareTerminal, "Run", `${programOf(command(i))} in the terminal`, `${command(i)} in the terminal`),
  read_terminal: () => step(SquareTerminal, "Read", "the terminal"),
  browser_open: (i) => step(Globe, "Open", `${site(str(i.url))} in a new tab`, `${str(i.url)} in a new tab`),
  browser_navigate: (i) => step(Globe, "Go to", site(str(i.url)), str(i.url)),
  browser_tabs: () => step(Globe, "List", "the browser tabs"),
  browser_snapshot: () => step(Globe, "Read", "the page"),
  browser_click: (i) => step(MousePointerClick, "Click", clip(str(i.ref), 30), str(i.ref)),
  browser_type: (i) => step(Type, "Type into", clip(str(i.ref), 30), str(i.ref)),
  browser_screenshot: () => step(Camera, "Take", "a screenshot"),
  browser_console: () => step(ScrollText, "Read", "the console"),
  list_chats: (i) => (i.query ? step(MessagesSquare, "Look for", `chats about ${clip(str(i.query))}`, `chats about ${str(i.query)}`) : step(MessagesSquare, "List", "chats")),
  read_chat: () => step(MessagesSquare, "Read", "a chat"),
  agent: subagent,
  // A task's: each branch a worktree with an agent of its own.
  start_branch: (i) => named(GitBranch, `Branch: ${str(i.title)}`),
  list_branches: () => step(GitBranch, "Check", "on the branches"),
  wait_for_branches: () => step(Hourglass, "Wait for", "the branches"),
  message_branch: (i) => step(MessagesSquare, "Message", clip(str(i.branch)), str(i.branch)),
  ask_user_text: askText,
  // Spec mode's: what it's doing with an item (as an earlier version had it too: working, and irrelevant, done with).
  item_status: (i) => {
    const done = i.status === "done" || i.status === "irrelevant";
    return named(done ? CircleCheck : LoaderCircle, `Item ${String(i.id ?? "")} ${done ? "done" : "in progress"}`);
  },
  ask_user_options: askOptions,
  show_widget: () => named(Shapes, "Visual"),
  ask_user_env_var: askSecret,
  // As an earlier version named them.
  wait_for_user: askText,
  ask_user: askOptions,
  request_env_var: askSecret,
  // Claude Code's
  Bash: run,
  Read: read,
  Write: write,
  Edit: edit,
  MultiEdit: edit,
  Glob: findFiles,
  Grep: searchFor,
  WebFetch: readPage,
  WebSearch: (i) => webSearch(str(i.query)),
  Task: subagent,
  Agent: subagent,
  TodoWrite: todos,
  // Codex's
  exec_command: run,
  shell: run,
  shell_command: run,
  // Codex's gives a patch; Cursor's, the file.
  apply_patch: (i) => {
    const files = [...str(i.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]);
    return files.length ? step(FilePen, "Edit", clip(files.map(baseName).join(", ")), files.join(", ")) : edit(i);
  },
  exec: () => step(SquareTerminal, "Run", "code"),
  update_plan: () => step(ListTodo, "Update", "the plan"),
  spawn_agent: subagent,
  // OpenCode's
  read,
  write,
  edit,
  list: listDir,
  webfetch: readPage,
  task: subagent,
  todowrite: todos,
  // Cursor's
  read_file_v2: read,
  run_terminal_cmd: run,
  run_terminal_command_v2: run,
  edit_file_v2: edit,
  search_replace: edit,
  delete_file: remove,
  rg: searchFor,
  ripgrep_raw_search: searchFor,
  grep_search: searchFor,
  codebase_search: searchFor,
  semantic_search_full: searchFor,
  file_search: findFiles,
  glob_file_search: findFiles,
  list_dir: listDir,
  list_dir_v2: listDir,
  read_lints: () => step(ScrollText, "Check", "for errors"),
  // Cursor's, and this app's: the provider's search (OpenAI's names no query), and reading a page.
  web_search: (i) => webSearch(str(i.searchTerm ?? i.search_term) || pattern(i)),
  web_fetch: readPage,
  task_v2: subagent,
  todo_write: todos,
};

const running = (part: Part) => part.state === "input-streaming" || part.state === "input-available";

/**
 * A call's icon and line, short, as far as it's got: "Running npm", "Ran npm" ("Run npm" if it
 * failed). `whole`: what it asks to do, all of it ("Run npm test --watch"), for the user to allow.
 * From the table, else in the agent's own words (`title`), else the tool's name.
 */
export function describeCall(part: Part, whole = false): [LucideIcon, string] {
  const name = getToolName(part);
  const { icon, verb, what, full } = tools[name]?.((part.input ?? {}) as Input) ?? named(Bot, part.title || name);
  const object = whole ? (full ?? what) : what;
  if (!verb) return [icon, object];
  const [doing, done] = VERBS[verb];
  const said = whole ? verb : running(part) ? doing : part.state === "output-available" ? done : verb;
  return [icon, `${said} ${object}`.trim()];
}

export { toldText } from "../shared/specState";

interface ToolGroupProps {
  /** Tool calls in a row in a reply, with no text between them. */
  calls: Part[];
  /** Tool calls waiting for the user, by id. */
  waiting?: ReadonlyMap<string, UserRequest>;
  onAnswer: (id: string, answer: RequestAnswer) => void;
  /** Says something to the agent: a secret's card has a line to reply on, in place of Skip. */
  onReply?: (text: string) => Promise<void>;
}

/**
 * Tool calls in a row, as one quiet line, "Ran tools" (a single call says what it does); opened,
 * a line per call. A call waiting for the user shows on its own either way.
 */
export function ToolGroup({ calls, waiting, onAnswer, onReply }: ToolGroupProps) {
  // Until it has what it asked for: once it has, it's a line, even before the request's gone.
  const asks = (call: Part) => running(call) && !!waiting?.has(call.toolCallId);
  const quiet = calls.filter((call) => !asks(call));
  const asking = calls.filter(asks);
  const busy = quiet.some(running);
  const [open, setOpen] = useState(false);
  return (
    <>
      {quiet.length === 1 ? (
        <ToolCall part={quiet[0]} onAnswer={onAnswer} />
      ) : (
        quiet.length > 1 && (
          <Collapsible.Root className="tool-group" open={open} onOpenChange={setOpen}>
            <Collapsible.Trigger className="tool-group-head">
              {busy ? <LoaderCircle size={13} className="spin" /> : <Wrench size={13} />}
              <span className="tool-group-title">{busy ? "Running tools" : "Ran tools"}</span>
              <ChevronRight size={12} className="tool-call-chevron" />
            </Collapsible.Trigger>
            {/* Closed, it has no body, rather than Radix's hidden one: a long chat has hundreds of groups. */}
            {open && (
              <Collapsible.Content className="tool-group-body">
                {quiet.map((call) => (
                  <ToolCall key={call.toolCallId} part={call} onAnswer={onAnswer} />
                ))}
              </Collapsible.Content>
            )}
          </Collapsible.Root>
        )
      )}
      {asking.map((call) => (
        <ToolCall key={call.toolCallId} part={call} request={waiting?.get(call.toolCallId)} onAnswer={onAnswer} onReply={onReply} />
      ))}
    </>
  );
}

interface ToolCallProps {
  part: Part;
  /** Set while the call waits for the user. */
  request?: UserRequest;
  onAnswer: (id: string, answer: RequestAnswer) => void;
  /** Says something to the agent: a secret's card has a line to reply on, in place of Skip. */
  onReply?: (text: string) => Promise<void>;
}

/**
 * One tool call: a quiet line saying what it does. It opens only to what came back that reads as
 * itself (an image, links, answers, a file by its name, an error); its input and output as raw
 * text aren't shown, and right-clicking it copies them. A card while it waits for the user.
 */
export function ToolCall({ part, request, onAnswer, onReply }: ToolCallProps) {
  // Waiting for the user to allow it, all of what it would do.
  const [Icon, title] = describeCall(part, !!request);
  const shown = part.state === "output-error" ? <p className="tool-call-error">{part.errorText}</p> : part.state === "output-available" ? <Output output={part.output} /> : null;
  const opens = part.state === "output-error" || (part.state === "output-available" && readsAsItself(part.output));
  const copy = (text: string) => void navigator.clipboard.writeText(text);
  const entries = (): MenuEntry[] => [
    { label: "Copy input", run: () => copy(JSON.stringify(part.input ?? {}, null, 2)) },
    ...(part.state === "output-available" ? [{ label: "Copy output", run: () => copy(outputText(part.output)) }] : []),
    ...(part.state === "output-error" ? [{ label: "Copy error", run: () => copy(part.errorText ?? "") }] : []),
  ];
  const head = (
    <>
      {running(part) && !request ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
      <span className="tool-call-title">{title}</span>
      {opens && <ChevronRight size={12} className="tool-call-chevron" />}
    </>
  );
  return (
    <MenuOn entries={entries}>
      <Collapsible.Root className={clsx("tool-call", request && "asking", part.state === "output-error" && "failed")}>
        {opens ? <Collapsible.Trigger className="tool-call-head">{head}</Collapsible.Trigger> : <div className="tool-call-head">{head}</div>}
        {/* A plugin's tool, asking: what it's to be given, to judge it by. */}
        {request?.kind === "approval" && request.always && <pre className="code tool-call-input">{JSON.stringify(part.input ?? {}, null, 2)}</pre>}
        {request && <Answer request={request} onAnswer={onAnswer} onReply={onReply} />}
        {opens && <Collapsible.Content className="tool-call-body">{shown}</Collapsible.Content>}
      </Collapsible.Root>
    </MenuOn>
  );
}

/** For a tool call that isn't in the reply shown: a subagent's approval. */
export function RequestCard({ request, onAnswer }: { request: UserRequest; onAnswer: (id: string, answer: RequestAnswer) => void }) {
  if (request.kind !== "approval") return null;
  const { icon: Icon, verb } = tools[request.tool]?.({}) ?? { icon: Bot };
  return (
    <div className="tool-call asking">
      <div className="tool-call-head">
        <Icon size={13} />
        <span className="tool-call-title">{request.summary}</span>
      </div>
      <Answer request={request} onAnswer={onAnswer} label={request.always ? "A subagent wants to use this:" : `A subagent wants to ${verb?.toLowerCase() ?? request.tool}:`} />
    </div>
  );
}

/**
 * What the user answers a waiting tool call with: Allow (or, a plugin's tool, Always allow: from then on) or Deny, the
 * questions' answers, or the secret. `onReply` says something to the agent: a secret's card has a line to reply on in place
 * of Skip, whose reply goes to it instead.
 */
export function Answer({
  request,
  onAnswer,
  label,
  onReply,
}: {
  request: UserRequest;
  onAnswer: (id: string, answer: RequestAnswer) => void;
  label?: string;
  onReply?: (text: string) => Promise<void>;
}) {
  if (request.kind === "questions") return <Questions questions={request.questions} onAnswer={(answer) => onAnswer(request.id, answer)} />;
  if (request.kind === "env") return <Secret name={request.name} reason={request.reason} onAnswer={(answer) => onAnswer(request.id, answer)} onReply={onReply} />;
  return (
    <div className="approval">
      <span className="approval-label">{label ?? "Allow this?"}</span>
      <button type="button" className="button primary" onClick={() => onAnswer(request.id, true)}>
        Allow
      </button>
      {request.always && (
        <button type="button" className="button" onClick={() => onAnswer(request.id, "always")}>
          Always allow
        </button>
      )}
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
export function Questions({ questions, onAnswer }: { questions: Question[]; onAnswer: (answer: RequestAnswer) => void }) {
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

/**
 * A secret typed into a hidden field; it goes to the main process only, which keeps it encrypted. With `onReply`, a line
 * to reply on under it in place of Skip: the reply goes to the agent, then the call ends with no secret, so the agent
 * has it as it goes on.
 */
function Secret({ name, reason, onAnswer, onReply }: { name: string; reason: string; onAnswer: (answer: RequestAnswer) => void; onReply?: (text: string) => Promise<void> }) {
  const [value, setValue] = useState("");
  const reply = useReply(
    onReply &&
      (async (text) => {
        await onReply(text);
        onAnswer(null);
      }),
  );
  return (
    <div className="secret">
      <p className="secret-reason">{reason}</p>
      <form
        className="secret-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onAnswer({ value });
        }}
      >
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
        {!onReply && (
          <button type="button" className="button" onClick={() => onAnswer(null)}>
            Skip
          </button>
        )}
      </form>
      <p className="secret-note">Encrypted on your computer. The AI never sees this key.</p>
      {onReply && <ReplyField {...reply} />}
    </div>
  );
}

/** What's typed on a line to reply on, and sending it: it's cleared as it goes, and back if it fails. */
export function useReply(onSend?: (text: string) => Promise<void>) {
  const [text, setText] = useState("");
  const send = () => {
    const typed = text.trim();
    if (!typed || !onSend) return;
    setText("");
    void onSend(typed).catch(() => setText(typed));
  };
  return { text, setText, send };
}

/**
 * A line to reply to the agent on: one line at first, then as tall as what's typed. Enter sends it; Shift+Enter is a new
 * line. With `onCancel`, Escape closes it, as leaving it empty does.
 */
export function ReplyField({ text, setText, send, autoFocus, onCancel }: ReturnType<typeof useReply> & { autoFocus?: boolean; onCancel?: () => void }) {
  return (
    <textarea
      autoFocus={autoFocus}
      className="spec-reply-input"
      aria-label="Reply"
      placeholder="Reply"
      rows={1}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && onCancel) return onCancel();
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        send();
      }}
      onBlur={() => !text.trim() && onCancel?.()}
    />
  );
}

/**
 * A checklist an agent keeps: a line saying how far it's got, which opens to its steps; the one
 * pinned under the chat open at first.
 */
export function TodoList({ part, pinned = false }: { part: Part; pinned?: boolean }) {
  const [opened, setOpened] = useState<boolean | null>(null);
  const title = todos((part.input ?? {}) as Input).what;
  return (
    <Collapsible.Root className={clsx("todo", pinned && "pinned")} open={opened ?? pinned} onOpenChange={setOpened}>
      <Collapsible.Trigger className="tool-call-head">
        <ListTodo size={13} />
        <span className="tool-call-title">{title}</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Content>
        <PlanSteps part={part} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** A checklist's steps, in a box: each with its state, the one being done a spinner, done ones checked. */
export function PlanSteps({ part }: { part: Part }) {
  return (
    <ul className="todo-list">
      {todosOf((part.input ?? {}) as Input).map((step, i) => {
        const Icon = step.status === "completed" ? CircleCheck : step.status === "in_progress" ? LoaderCircle : step.status === "cancelled" ? CircleX : Circle;
        return (
          <li key={i} className={clsx("todo-step", step.status)}>
            <Icon size={14} className={clsx(Icon === LoaderCircle && "spin")} />
            <span>{step.content}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A tool's output as text, to copy: its text where it has one, else all of it. */
function outputText(output: unknown): string {
  if (typeof output === "string") return output;
  const o = (output ?? {}) as Record<string, unknown>;
  const text = [o.output, o.content, o.screen, o.report, o.matches, o.transcript].find((v) => typeof v === "string");
  return typeof text === "string" ? text : JSON.stringify(output, null, 2);
}

/** Whether a tool's output reads as itself in the chat (an image, links, answers, a file by its name), rather than as raw text. */
function readsAsItself(output: unknown): boolean {
  if (typeof output !== "object" || output === null) return false;
  const o = output as Record<string, unknown>;
  const results = Array.isArray(output) ? output : Array.isArray(o.sources) ? o.sources : null;
  return (
    (typeof o.data === "string" && typeof o.mediaType === "string") ||
    !!(results?.length && results.every((r) => typeof (r as Input | null)?.url === "string")) ||
    !!(o.answers && typeof o.answers === "object") ||
    typeof o.image === "string"
  );
}

/** What a tool's output shows as, opened: only what reads as itself (see readsAsItself). */
function Output({ output }: { output: unknown }) {
  if (!readsAsItself(output)) return null;
  const o = output as Record<string, unknown>;
  // A file the agent read as itself: an image shows; a PDF, by its name.
  if (typeof o.data === "string" && typeof o.mediaType === "string") {
    return o.mediaType.startsWith("image/") ? (
      <img className="tool-call-image" alt={str(o.path) || "Image"} src={`data:${o.mediaType};base64,${o.data}`} />
    ) : (
      <p className="tool-call-note">{`${str(o.path ?? o.url)} (${o.mediaType})`}</p>
    );
  }
  // Web search results: links to them.
  const results = Array.isArray(output) ? output : Array.isArray(o.sources) ? o.sources : null;
  if (results?.length && results.every((r) => typeof (r as Input | null)?.url === "string")) {
    return (
      <ul className="tool-call-links">
        {(results as Input[]).map((r, i) => (
          <li key={i}>
            <a className="link" href={str(r.url)} target="_blank" rel="noreferrer">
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
  return <img className="tool-call-image" alt="Screenshot" src={`data:${str(o.mediaType) || "image/png"};base64,${str(o.image)}`} />;
}
