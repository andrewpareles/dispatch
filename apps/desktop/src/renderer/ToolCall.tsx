import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import {
  Bot,
  Camera,
  ChevronRight,
  FilePen,
  FileText,
  Globe,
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

type Part = ToolUIPart | DynamicToolUIPart;
type Input = Record<string, unknown>;

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** An icon and a short line saying what each tool call does. */
const describe: Record<string, (input: Input) => [LucideIcon, string]> = {
  bash: (i) => [SquareTerminal, `${i.run_in_background ? "Start " : "Run "}${str(i.command)}`],
  read_file: (i) => [FileText, `Read ${str(i.path)}`],
  write_file: (i) => [FilePen, `Write ${str(i.path)}`],
  edit_file: (i) => [FilePen, `Edit ${str(i.path)}`],
  glob: (i) => [Search, `Find files ${str(i.pattern)}`],
  grep: (i) => [Search, `Search for ${str(i.pattern)}`],
  task_output: (i) => [Timer, `Check ${str(i.id)}`],
  task_stop: (i) => [Timer, `Stop ${str(i.id)}`],
  run_in_terminal: (i) => [SquareTerminal, `In the terminal: ${str(i.command)}`],
  read_terminal: () => [SquareTerminal, "Read the terminal"],
  browser_navigate: (i) => [Globe, `Open ${str(i.url)}`],
  browser_snapshot: () => [Globe, "Read the page"],
  browser_click: (i) => [MousePointerClick, `Click ${str(i.ref)}`],
  browser_type: (i) => [Type, `Type into ${str(i.ref)}`],
  browser_screenshot: () => [Camera, "Take a screenshot"],
  browser_console: () => [ScrollText, "Read the console"],
  list_chats: (i) => [MessagesSquare, i.query ? `Look for chats about ${str(i.query)}` : "List chats"],
  read_chat: () => [MessagesSquare, "Read a chat"],
  agent: (i) => [Bot, `Subagent: ${str(i.description)}`],
};

interface ToolCallProps {
  part: Part;
  /** Set while the call waits for the user. */
  approval?: Approval;
  onAnswer(id: string, allowed: boolean): void;
}

/** One tool call in a reply: what it does, then (on click) its input and result. */
export function ToolCall({ part, approval, onAnswer }: ToolCallProps) {
  const name = getToolName(part);
  const input = (part.input ?? {}) as Input;
  const [Icon, title] = describe[name]?.(input) ?? [Bot, name];
  const running = part.state === "input-streaming" || part.state === "input-available";
  return (
    <Collapsible.Root className={clsx("tool-call", part.state === "output-error" && "failed")}>
      <Collapsible.Trigger className="tool-call-head">
        {running && !approval ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
        <span className="tool-call-title">{title}</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      {approval && <ApprovalButtons approval={approval} onAnswer={onAnswer} />}
      <Collapsible.Content className="tool-call-body">
        <pre>{JSON.stringify(input, null, 2)}</pre>
        {part.state === "output-available" && <Output output={part.output} />}
        {part.state === "output-error" && <pre className="error">{part.errorText}</pre>}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** For a tool call that isn't in the reply shown, e.g. a subagent's. */
export function ApprovalCard({ approval, onAnswer }: { approval: Approval; onAnswer(id: string, allowed: boolean): void }) {
  const [Icon, title] = describe[approval.tool]?.({}) ?? [Bot, approval.tool];
  return (
    <div className="tool-call">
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
