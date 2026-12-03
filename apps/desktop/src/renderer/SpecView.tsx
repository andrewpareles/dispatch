import type { UIMessage } from "ai";
import clsx from "clsx";
import { Check, CirclePause, CircleStop, Info, LoaderCircle, Minus, Pencil, Undo2, type LucideIcon } from "lucide-react";
import { Fragment, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { callText, quoteOf } from "../shared/spec";
import { ended, isTool, logOf, shownState, specOf, type Item } from "../shared/specState";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import { Markdown } from "./Markdown";
import { Answer, Questions, ReplyField, RequestCard, ToolCall, useReply, type Part } from "./ToolCall";
import { Tip } from "./Tip";
import "./SpecView.css";

/** The icon for what an item's line shows of its state (see `shownState`). */
const ICONS: Record<ReturnType<typeof shownState>, { icon: LucideIcon; label: string }> = {
  done: { icon: Check, label: "Done" },
  irrelevant: { icon: Minus, label: "Irrelevant" },
  paused: { icon: CirclePause, label: "Paused" },
  revoked: { icon: CircleStop, label: "Revoked" },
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
 * under it the latest thing the agent put to them about it (a note, or a question's answer, over a line
 * to reply on; questions, or what it waits for, on a card of their own), until they reply, and what its
 * reply waits on them for (a secret), and a box to add more to it, from its pencil. Then what waits on
 * them that's about no item (a command to allow, say).
 */
export function SpecView({ thread, messages, replying, requests, onAnswer, onSend }: SpecViewProps) {
  // The reply going, or one that's just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const items = useMemo(() => specOf(log, replying, thread.notesDone), [log, replying, thread.notesDone]);
  // What the agent asks of them, under the item its call names by its number; the rest (commands to allow, which name none), under the items.
  const calls = useMemo(() => callsIn(log), [log]);
  const [asks, rest] = useMemo(() => {
    const ids = new Set(items.map((item) => item.id));
    const asks = new Map<number, UserRequest[]>();
    const rest: UserRequest[] = [];
    for (const request of requests) {
      const id = request.kind === "approval" ? null : (calls.get(request.id)?.input as { id?: unknown } | undefined)?.id;
      if (typeof id === "number" && ids.has(id)) asks.set(id, [...(asks.get(id) ?? []), request]);
      else rest.push(request);
    }
    return [asks, rest] as const;
  }, [items, calls, requests]);
  return (
    <div className="spec-view">
      <ol className="spec">
        {items.map((item) => (
          <SpecRow key={item.key} item={item} replying={replying} asks={(item.id !== null && asks.get(item.id)) || none} onAnswer={onAnswer} onSend={onSend} />
        ))}
      </ol>
      <Requests messages={log} requests={rest} onAnswer={onAnswer} />
    </div>
  );
}

const none: UserRequest[] = [];

/** The chat's tool calls, by their IDs. */
const callsIn = (messages: UIMessage[]) => new Map(messages.flatMap((m) => (m.role === "assistant" ? m.parts.filter(isTool) : [])).map((part) => [part.toolCallId, part as Part]));

/** What waits on the user that's about no item (or suite, in tests mode): each where the chat has its call, else on its own (a subagent's). */
export function Requests({ messages, requests, onAnswer }: { messages: UIMessage[]; requests: UserRequest[]; onAnswer(id: string, answer: RequestAnswer): void }) {
  const calls = useMemo(() => callsIn(messages), [messages]);
  return requests.map((request) => {
    const call = calls.get(request.id);
    return call ? <ToolCall key={request.id} part={call} request={request} onAnswer={onAnswer} /> : <RequestCard key={request.id} request={request} onAnswer={onAnswer} />;
  });
}

interface SpecRowProps {
  item: Item;
  replying: boolean;
  /** What the agent's reply waits on the user for about it: a secret to give. */
  asks: UserRequest[];
  onAnswer(id: string, answer: RequestAnswer): void;
  onSend(text: string): Promise<void>;
}

function SpecRow({ item, replying, asks, onAnswer, onSend }: SpecRowProps) {
  // All of its words, rather than a line.
  const [open, setOpen] = useState(false);
  // The box to add more to it in, once its pencil (Add more) opens it.
  const [adding, setAdding] = useState(false);
  const state = ICONS[shownState(item.state, replying)];
  const Icon = state.icon;
  const { id, shown } = item;
  // An item with no number (from before they were numbered) is answered as "[response] …".
  const respond = (text: string) => onSend(callText({ name: "response", id, text }));
  // Under the answer to a question from before every message was numbered, the question by its words: more may have been asked since.
  const respondToAnswer = id !== null ? respond : (text: string) => onSend(callText({ name: "response", id, text, about: quoteOf(item.text) }));
  // Whether the press a click on its line ends began on its words: only such a press selects some of them.
  const pressedWords = useRef(false);
  // A click on its line opens its words, and closes them unless it selected some of them (they can be selected); not one on
  // its buttons or in its menu (whose clicks come here too).
  const toggle = (event: MouseEvent<HTMLDivElement>) => {
    const line = event.currentTarget;
    if (!line.contains(event.target as Node) || (event.target as Element).closest(".spec-buttons")) return;
    const selection = window.getSelection();
    const selected = pressedWords.current && !!selection && !selection.isCollapsed && line.contains(selection.anchorNode);
    setOpen((was) => !was || selected);
  };
  // A revoked item takes no replies.
  const replies = item.state !== "revoked";
  return (
    <li className="spec-item" data-state={item.state}>
      <div className="spec-line" onMouseDown={(event) => (pressedWords.current = !!(event.target as Element).closest(".spec-text"))} onClick={toggle}>
        {/* Its number, then its state: one with no number keeps the number's room, so its state and words line up with the others'. */}
        {item.question ? (
          <Tip label="Question">
            <span className="spec-id spec-q">-</span>
          </Tip>
        ) : (
          <span className="spec-id">{id}</span>
        )}
        <Icon size={14} className={clsx("spec-state", Icon === LoaderCircle && "spin")} role="img" aria-label={state.label} />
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
          {id !== null && !item.question && item.state !== "revoked" && (
            <ItemButton label="Add more" onClick={() => setAdding(true)}>
              <Pencil size={14} />
            </ItemButton>
          )}
          {id !== null && !item.question && !ended(item) && (
            <ItemButton label="Revoke" onClick={() => void onSend(callText({ name: "revoke", id })).catch(() => {})}>
              <Undo2 size={14} />
            </ItemButton>
          )}
        </span>
      </div>
      {/* What the agent told them, or a question's answer: the same, dimmed after an ⓘ, over a line to reply on. */}
      {(shown?.kind === "note" || shown?.kind === "answer") && (
        <div key={shown.key} className="spec-told">
          <Info size={13} className="spec-told-icon" />
          <Markdown text={shown.text} />
        </div>
      )}
      {/* Its own line for each: what was typed for one that's gone isn't left for the next. */}
      {(shown?.kind === "note" || shown?.kind === "answer") && replies && <ReplyLine key={`${shown.key}-reply`} onSend={shown.kind === "answer" ? respondToAnswer : respond} />}
      {/* A secret its reply waits for; replied to instead, the reply goes first, so the agent has it as it goes on. */}
      {asks.map((request) => (
        <Fragment key={request.id}>
          <div className="spec-followup">API Key Request:</div>
          <div className="spec-request">
            <Answer request={request} onAnswer={onAnswer} onReply={respond} />
          </div>
        </Fragment>
      ))}
      {(shown?.kind === "waiting" || shown?.kind === "questions") && <div className="spec-followup">Followup:</div>}
      {shown?.kind === "waiting" && (
        <div key={shown.key} className="spec-waiting">
          <WaitCard what={shown.what} message={shown.message} onSend={replies ? respond : undefined} />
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
      {adding && id !== null && <AddBox onSend={(text) => onSend(callText({ name: "add", id, text }))} onClose={() => setAdding(false)} />}
    </li>
  );
}

function ItemButton({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  return (
    <Tip label={label}>
      {/* Only a first click counts: a double click's second would land on what takes its place once this one's done. */}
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
  const [text, setText] = useState("");
  return (
    <div className="spec-add">
      <textarea
        autoFocus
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

/** A line to reply on: Enter sends what's typed (Shift+Enter is a new line). */
function ReplyLine({ onSend }: { onSend(text: string): Promise<void> }) {
  const reply = useReply(onSend);
  return (
    <div className="spec-reply">
      <ReplyField {...reply} />
    </div>
  );
}

/**
 * What the agent waits on them for, on a card as its questions are: in a few words, then in full (as an earlier version's has
 * it, the few words alone); a line to reply on, and Reply.
 */
function WaitCard({ what, message, onSend }: { what: string; message?: string; onSend?(text: string): Promise<void> }) {
  const reply = useReply(onSend);
  return (
    <div className="questions">
      <div className="question">
        <div className="question-text">
          {message ? (
            <>
              <span className="question-header spec-waiting-what">{what}</span>
              <Markdown text={message} />
            </>
          ) : (
            <span className="spec-waiting-what">{what}</span>
          )}
        </div>
        {onSend && <ReplyField {...reply} />}
      </div>
    </div>
  );
}
