import type { UIMessage } from "ai";
import clsx from "clsx";
import { Check, CirclePause, CircleSlash, Info, LoaderCircle, Minus, Pause, Play, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { callText, type ItemCall } from "../shared/spec";
import { ended, isTool, logOf, shownState, specOf, type Item } from "../shared/specState";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import { Markdown } from "./Markdown";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import { Questions, RequestCard, ToolCall, type Part } from "./ToolCall";
import { Tip } from "./Tip";
import "./SpecView.css";

/** The icon for what an item's line shows of its state (see `shownState`). */
const ICONS: Record<NonNullable<ReturnType<typeof shownState>>, { icon: LucideIcon; label: string }> = {
  done: { icon: Check, label: "Done" },
  irrelevant: { icon: Minus, label: "Irrelevant" },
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
  /** Marks what the agent told the user about an item (its tell_user call, by ID) as done: it no longer shows. */
  onNoteDone(note: string): void;
}

/**
 * Spec mode: the chat as what the user asked for, an item a line, with what's become of each, and
 * under it the latest thing the agent put to them about it (with a line to reply on; a note, Mark as
 * Done beside it too), until they reply, and a box to add more to it, from its ⋯. Then what waits on
 * them that's about no item (a command to allow, say).
 */
export function SpecView({ thread, messages, replying, requests, onAnswer, onSend, onNoteDone }: SpecViewProps) {
  // The reply going, or one that's just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const items = useMemo(() => specOf(log, replying, thread.notesDone), [log, replying, thread.notesDone]);
  return (
    <div className="spec-view">
      <ol className="spec">
        {items.map((item) => (
          <SpecRow key={item.key} item={item} replying={replying} onSend={onSend} onNoteDone={onNoteDone} />
        ))}
      </ol>
      <Requests messages={log} requests={requests} onAnswer={onAnswer} />
    </div>
  );
}

/** What waits on the user that's about no item (or suite, in tests mode): each where the chat has its call, else on its own (a subagent's). */
export function Requests({ messages, requests, onAnswer }: { messages: UIMessage[]; requests: UserRequest[]; onAnswer(id: string, answer: RequestAnswer): void }) {
  const calls = useMemo(() => new Map(messages.flatMap((m) => (m.role === "assistant" ? m.parts.filter(isTool) : [])).map((part) => [part.toolCallId, part as Part])), [messages]);
  return requests.map((request) => {
    const call = calls.get(request.id);
    return call ? <ToolCall key={request.id} part={call} request={request} onAnswer={onAnswer} /> : <RequestCard key={request.id} request={request} onAnswer={onAnswer} />;
  });
}

interface SpecRowProps {
  item: Item;
  replying: boolean;
  onSend(text: string): Promise<void>;
  onNoteDone(note: string): void;
}

function SpecRow({ item, replying, onSend, onNoteDone }: SpecRowProps) {
  // All of its words, rather than a line.
  const [open, setOpen] = useState(false);
  // The box to add more to it in, once ⋯ Add more opens it.
  const [adding, setAdding] = useState(false);
  // A question answered: nothing; its answer's under it.
  const look = item.question && item.state === "done" ? null : shownState(item.state, replying);
  const state = look && ICONS[look];
  const Icon = state?.icon;
  const { id, shown } = item;
  const act = (name: ItemCall["name"]) => {
    if (id !== null) void onSend(callText({ name, id })).catch(() => {});
  };
  // An item with no number (from before they were numbered) is answered as "[response] …".
  const respond = (text: string) => onSend(callText({ name: "response", id, text }));
  const pausable = id !== null && (item.state === "queued" || item.state === "working" || item.state === "waiting");
  const resumable = id !== null && (item.state === "paused" || item.state === "stopped");
  const menu: MenuEntry[] =
    id === null || item.state === "revoked"
      ? []
      : [{ label: "Add more", run: () => setAdding(true) }, ...(ended(item) ? [] : [{ label: "Revoke", run: () => act("revoke") }])];
  // A click on its line opens or closes its words: not one that ends selecting some of them (its words can be selected), nor
  // one on its buttons or in its menu (whose clicks come here too). A double-click selects a word: what its first click did, undone.
  const toggle = (event: MouseEvent<HTMLDivElement>) => {
    const line = event.currentTarget;
    if (!line.contains(event.target as Node) || (event.target as Element).closest(".spec-buttons")) return;
    if (event.detail === 2) return setOpen((was) => !was);
    const selection = window.getSelection();
    if (event.detail > 2 || (selection && !selection.isCollapsed && line.contains(selection.anchorNode))) return;
    setOpen((was) => !was);
  };
  return (
    <li className="spec-item" data-state={item.state}>
      <div className="spec-line" onClick={toggle}>
        {/* Its number, then its state: one with no number keeps the number's room, so its state and words line up with the others'. */}
        {item.question ? (
          <Tip label="Question">
            <span className="spec-id spec-q">-</span>
          </Tip>
        ) : (
          <span className="spec-id">{id}</span>
        )}
        {Icon ? <Icon size={14} className={clsx("spec-state", Icon === LoaderCircle && "spin")} role="img" aria-label={state.label} /> : <span className="spec-state" />}
        <div
          className={clsx("spec-text", open && "expanded")}
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            setOpen(!open);
          }}
        >
          {item.text}
        </div>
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
          <Info size={13} className="spec-told-icon" />
          <Markdown text={shown.text} />
        </div>
      )}
      {shown?.kind === "answer" && (
        <div key={shown.key} className="spec-answer">
          <Markdown text={shown.text} />
        </div>
      )}
      {shown && shown.kind !== "note" && shown.kind !== "answer" && <div className="spec-followup">Followup:</div>}
      {shown?.kind === "waiting" && (
        <div key={shown.key} className="spec-waiting">
          <p className="spec-waiting-what">{shown.what}</p>
          {shown.message && <Markdown text={shown.message} />}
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
      {/* A line to reply on under what the agent put to them; under a note, Mark as Done beside it, as they may have nothing to say. */}
      {item.state !== "revoked" && shown && shown.kind !== "answer" && <ReplyBox onSend={respond} onDone={shown.kind === "note" ? () => onNoteDone(shown.key) : undefined} />}
      {adding && id !== null && <AddBox onSend={(text) => onSend(callText({ name: "add", id, text }))} onClose={() => setAdding(false)} />}
    </li>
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

/**
 * A box to add more to an item in, sent as "[add to n] …": Enter sends it and closes it (Shift+Enter
 * is a new line); Escape, or leaving it empty, closes it.
 */
function AddBox({ onSend, onClose }: { onSend(text: string): Promise<void>; onClose(): void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  // Focused a frame later: the ⋯ menu it's opened from still traps focus as it closes.
  useEffect(() => {
    const frame = requestAnimationFrame(() => box.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="spec-add">
      <textarea
        ref={box}
        className="spec-add-input"
        aria-label="Add more"
        placeholder="Add more"
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return onClose();
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          const typed = text.trim();
          if (!typed) return;
          setText("");
          void onSend(typed).then(onClose, () => setText(typed));
        }}
        onBlur={() => !text.trim() && onClose()}
      />
    </div>
  );
}

/** A line to reply to an item with, sent as "[response n] …" ("[response] …" for one with no number); and Mark as Done after it, for a note. */
function ReplyBox({ onSend, onDone }: { onSend(text: string): Promise<void>; onDone?(): void }) {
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
      {onDone && (
        <button type="button" className="button" onClick={onDone}>
          Mark as Done
        </button>
      )}
    </form>
  );
}
