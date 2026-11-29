import type { UIMessage } from "ai";
import clsx from "clsx";
import { Check, ChevronRight, CirclePause, CircleSlash, LoaderCircle, Pause, Play, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { ended, isTool, logOf, shownState, specOf, type Answered, type Entry, type Item } from "../shared/specState";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import { Markdown } from "./Markdown";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import { MessageList } from "./ThreadView";
import { Questions, RequestCard, ToolCall, type Part } from "./ToolCall";
import { Tip } from "./Tip";
import "./SpecView.css";

/** The icon for what an item's line shows of its state (see `shownState`). */
const ICONS: Record<NonNullable<ReturnType<typeof shownState>>, { icon: LucideIcon; label: string }> = {
  done: { icon: Check, label: "Done" },
  paused: { icon: CirclePause, label: "Paused" },
  revoked: { icon: CircleSlash, label: "Revoked" },
  working: { icon: LoaderCircle, label: "Working on it" },
};

interface SpecViewProps {
  thread: Thread;
  /** The chat's messages as they stream: the reply going is the last. */
  messages: UIMessage[];
  replying: boolean;
  /** Tool calls in this chat waiting for the user. */
  requests: UserRequest[];
  onAnswer(id: string, answer: RequestAnswer): void;
  /** Sends a message of the spec: an action on an item, or a reply to one. */
  onSend(text: string): Promise<void>;
}

/**
 * Spec mode: the chat as what the user asked for, an item a line, with what's become of each, and
 * under it the latest thing the agent put to them about it, with a line to reply on, until they
 * reply. Then what waits on them that's about no item (a command to allow, say); and the chat
 * itself, one for all the items, in a line, Full response, which opens to what went on.
 */
export function SpecView({ thread, messages, replying, requests, onAnswer, onSend }: SpecViewProps) {
  // The reply going, or one that's just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const { items, full } = useMemo(() => specOf(log, replying), [log, replying]);
  // The calls that wait on the user, where the chat has them (else a subagent's).
  const calls = useMemo(() => new Map(log.flatMap((m) => (m.role === "assistant" ? m.parts.filter(isTool) : [])).map((part) => [part.toolCallId, part as Part])), [log]);
  const [open, setOpen] = useState(false);
  return (
    <div className="spec-view">
      <ol className="spec">
        {items.map((item) => (
          <SpecRow key={item.key} item={item} replying={replying} onSend={onSend} />
        ))}
      </ol>
      {requests.map((request) => {
        const call = calls.get(request.id);
        return call ? <ToolCall key={request.id} part={call} request={request} onAnswer={onAnswer} /> : <RequestCard key={request.id} request={request} onAnswer={onAnswer} />;
      })}
      {full.length > 0 && (
        <Collapsible.Root className="spec-full" open={open} onOpenChange={setOpen}>
          <Collapsible.Trigger className="tool-group-head">
            <span className="tool-group-title">Full response</span>
            <ChevronRight size={12} className="tool-call-chevron" />
          </Collapsible.Trigger>
          <Collapsible.Content className="spec-work">
            <History entries={full} />
          </Collapsible.Content>
        </Collapsible.Root>
      )}
    </div>
  );
}

interface SpecRowProps {
  item: Item;
  replying: boolean;
  onSend(text: string): Promise<void>;
}

function SpecRow({ item, replying, onSend }: SpecRowProps) {
  // All of its words, rather than a line.
  const [open, setOpen] = useState(false);
  const look = shownState(item.state, replying);
  const state = look && ICONS[look];
  const Icon = state?.icon;
  const { id, shown } = item;
  const act = (action: "pause" | "resume" | "revoke") => void onSend(`[${action} ${id}]`).catch(() => {});
  // An item with no number (from before they were numbered) is answered as "[response] …".
  const respond = (text: string) => onSend(id === null ? `[response] ${text}` : `[response ${id}] ${text}`);
  const pausable = id !== null && (item.state === "queued" || item.state === "working" || item.state === "waiting");
  const resumable = id !== null && (item.state === "paused" || item.state === "stopped");
  const menu: MenuEntry[] = id !== null && !ended(item) ? [{ label: "Revoke", run: () => act("revoke") }] : [];
  return (
    <li className="spec-item" data-state={item.state}>
      <div className="spec-line">
        {Icon ? <Icon size={14} className={clsx("spec-state", Icon === LoaderCircle && "spin")} role="img" aria-label={state.label} /> : <span className="spec-state" />}
        {id !== null && <span className="spec-id">{id}</span>}
        <button type="button" className={clsx("spec-text", open && "expanded")} aria-expanded={open} onClick={() => setOpen(!open)}>
          {item.text}
        </button>
        <span className="spec-buttons">
          {pausable && (
            <ItemButton label="Pause" onClick={() => act("pause")}>
              <Pause size={14} />
            </ItemButton>
          )}
          {resumable && (
            <ItemButton label="Resume" onClick={() => act("resume")}>
              <Play size={14} />
            </ItemButton>
          )}
          {menu.length > 0 && <MoreMenu entries={menu} />}
        </span>
      </div>
      {shown?.kind === "note" && (
        <div key={shown.key} className="spec-told">
          <Markdown text={shown.text} />
        </div>
      )}
      {shown?.kind === "waiting" && (
        <div key={shown.key} className="spec-waiting">
          {shown.what}
        </div>
      )}
      {shown?.kind === "questions" && (
        <div key={shown.key} className="spec-ask">
          <Questions
            questions={shown.questions}
            onAnswer={(answer) => {
              const text = answer && typeof answer === "object" ? Object.entries(answer).map(([q, a]) => `${q} ${a}`).join("\n") : "Skipped.";
              void respond(text).catch(() => {});
            }}
          />
        </div>
      )}
      {item.state !== "revoked" && shown && <ReplyBox onSend={respond} />}
    </li>
  );
}

/** The chat's replies and the user's messages as a chat shows them, and questions answered as the questions and answers they were. */
function History({ entries }: { entries: Entry[] }) {
  // Messages in a row go together, so the chat's way of showing them (its tool calls gathered into a line, say) holds across them.
  const runs: (UIMessage[] | Answered)[] = [];
  for (const entry of entries) {
    const last = runs.at(-1);
    if (!("role" in entry)) runs.push(entry);
    else if (Array.isArray(last)) last.push(entry);
    else runs.push([entry]);
  }
  return runs.map((run) =>
    Array.isArray(run) ? (
      <MessageList key={run[0].id} messages={run} />
    ) : (
      <dl key={run.key} className="spec-qa">
        {run.pairs.map((pair, i) => (
          <div key={i}>
            <dt>{pair.asked}</dt>
            <dd>{pair.answer}</dd>
          </div>
        ))}
      </dl>
    ),
  );
}

function ItemButton({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  return (
    <Tip label={label}>
      {/* Pause and Resume take each other's place: a double click's second click would undo its first, so only a first counts. */}
      <button type="button" className="row-button" aria-label={label} onClick={(e) => e.detail <= 1 && onClick()}>
        {children}
      </button>
    </Tip>
  );
}

/** A line to reply to an item with, sent as "[response n] …" ("[response] …" for one with no number). */
function ReplyBox({ onSend }: { onSend(text: string): Promise<void> }) {
  const [text, setText] = useState("");
  return (
    <form
      className="spec-reply"
      onSubmit={(e) => {
        e.preventDefault();
        const typed = text.trim();
        if (!typed) return;
        setText("");
        void onSend(typed).catch(() => setText(typed));
      }}
    >
      <input className="spec-reply-input" aria-label="Reply to this item" placeholder="Reply" value={text} onChange={(e) => setText(e.target.value)} />
    </form>
  );
}
