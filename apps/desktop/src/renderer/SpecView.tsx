import type { UIMessage } from "ai";
import clsx from "clsx";
import { ArchiveRestore, Check, ChevronDown, CirclePause, CircleStop, CornerDownRight, Hourglass, Info, KeyRound, LoaderCircle, MessageCircleQuestion, Pencil, Shapes, Trash2, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { callText } from "../shared/spec";
import { isTool, logOf, shownState, specOf, type Followup, type Item } from "../shared/specState";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import { Markdown } from "./Markdown";
import { Answer, Questions, ReplyField, RequestCard, ToolCall, useReply, type Part } from "./ToolCall";
import { Tip } from "./Tip";
import { Widget } from "./Widget";
import "./SpecView.css";

/** The icon for what an item's line shows of its state (see `shownState`); waiting on the user, it's an orange dot. */
const ICONS: Record<Exclude<ReturnType<typeof shownState>, "awaiting">, { icon: LucideIcon; label: string }> = {
  done: { icon: Check, label: "Done" },
  paused: { icon: CirclePause, label: "Paused" },
  revoked: { icon: CircleStop, label: "Revoked" },
  in_progress: { icon: LoaderCircle, label: "In progress" },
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
  /** Someone else's task, shared with the org: its items shown, nothing to mark, revoke or reply to. */
  readOnly?: boolean;
}

/**
 * Spec mode: the chat as what the user asked for, an item a line, with what's become of each, which opens (all its words,
 * and under them its followups: what the agent put to them about it, and what they said back) and closes, animated; then
 * what of those waits on them (what it told them, its questions, what it needs from them, a secret
 * its reply waits for), and a bar to reply on. Then what waits on them that's about no item (a command
 * to allow, say).
 */
export function SpecView({ thread, messages, replying, requests, onAnswer, onSend, readOnly = false }: SpecViewProps) {
  // The reply going, or one that's just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const items = useMemo(() => specOf(log, replying), [log, replying]);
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
  // From before every message was numbered: the newest with no number, which "[response] …" is about.
  const unnumbered = items.filter((item) => item.id === null).at(-1)?.key;
  return (
    <div className="spec-view">
      <ol className="spec">
        {items.map((item) => (
          <SpecRow
            key={item.key}
            item={item}
            replying={replying}
            asks={(item.id !== null && asks.get(item.id)) || none}
            repliable={!readOnly && (item.id !== null || item.key === unnumbered)}
            readOnly={readOnly}
            onAnswer={onAnswer}
            onSend={onSend}
          />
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
  /** Whether it can be replied to: by its number; one with none, if it's the newest. */
  repliable: boolean;
  /** Someone else's: nothing to mark or revoke. */
  readOnly: boolean;
  onAnswer(id: string, answer: RequestAnswer): void;
  onSend(text: string): Promise<void>;
}

/**
 * An item's words as they show: no more than one line break in a row, a run of blank lines showing as one break. The rest of
 * each run stays in its words, unseen and taking no room, so selecting and copying them has every break.
 */
function oneBreak(text: string): ReactNode {
  // Runs of two or more breaks (blank lines with only spaces in them too), at the odd places.
  return text.split(/(\n(?:[ \t]*\n)+)/).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <Fragment key={i}>
        {"\n"}
        <span className="spec-breaks">{part.slice(1)}</span>
      </Fragment>
    ),
  );
}

/** How far a press on an item's line moves, in pixels, before it's a drag (selecting some of its words) rather than a click. */
const DRAG = 4;

function SpecRow({ item, replying, asks, repliable, readOnly, onAnswer, onSend }: SpecRowProps) {
  // All of its words, rather than a line, and its followups under them.
  const [open, setOpen] = useState(false);
  // The bar to reply on, once its Reply button opens it.
  const [replyOpen, setReplyOpen] = useState(false);
  const shown = shownState(item, replying, asks.length > 0);
  const { id } = item;
  // More about it, as "[text n] …"; or one with no number (from before every message was numbered), "[response] …". Not a
  // revoked one's: it takes no replies, until it's taken back.
  const revoked = item.state === "revoked";
  const send = !repliable || revoked ? undefined : (text: string) => onSend(callText(id !== null ? { name: "text", id, text } : { name: "reply", text }));
  // Marked done (what the agent told them seen), from its buttons or from under what it told them: it closes as it's pressed,
  // its followups too, though it was done already (the agent marked it so, and only what it told them waited). Done, a reply
  // opens it again.
  const done =
    id === null || readOnly
      ? undefined
      : () => {
          setOpen(false);
          setReplyOpen(false);
          void onSend(callText({ name: "done", id })).catch(() => {});
        };
  // Done (they marked it so, or the agent did), it closes: its words to a line, its followups and its bar to reply on gone.
  const finished = item.state === "done";
  useEffect(() => {
    if (!finished) return;
    setOpen(false);
    setReplyOpen(false);
  }, [finished]);
  // Where the press a click on its line ends began, and whether some of the item was selected as it did (read then: the press
  // itself clears it).
  const pressed = useRef({ x: 0, y: 0, selected: false });
  // A click on its line opens its words, or closes them. A drag across them (selecting some) only opens them, so what it
  // selected stays put; and so does a click while some of it is selected. Not a click on its buttons or in its menu (whose
  // clicks come here too).
  const toggle = (event: MouseEvent<HTMLDivElement>) => {
    const line = event.currentTarget;
    if (!line.contains(event.target as Node) || (event.target as Element).closest(".spec-buttons")) return;
    const { x, y, selected } = pressed.current;
    const dragged = Math.hypot(event.clientX - x, event.clientY - y) >= DRAG;
    // A click while some of it was selected only lets go of that.
    if (selected && !dragged) window.getSelection()?.removeAllRanges();
    setOpen((was) => !was || dragged || selected);
  };
  const press = (event: MouseEvent<HTMLDivElement>) => {
    const selection = window.getSelection();
    const item = event.currentTarget.closest(".spec-item");
    const selected = !!selection && !selection.isCollapsed && !!item && selection.containsNode(item, true);
    pressed.current = { x: event.clientX, y: event.clientY, selected };
  };
  const state = shown === "awaiting" ? null : ICONS[shown];
  return (
    <li className="spec-item" data-state={item.state}>
      <div className="spec-line" onMouseDown={press} onClick={toggle}>
        {/* Its number, then its state: one with no number keeps the number's room, so its state and words line up with the others'. */}
        <span className="spec-id">{id}</span>
        {state ? (
          <state.icon size={14} className={clsx("spec-state", state.icon === LoaderCircle && "spin")} role="img" aria-label={state.label} />
        ) : (
          <span className="spec-state spec-dot" role="img" aria-label="Waiting on you" />
        )}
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
          {oneBreak(item.text)}
        </div>
        {/* Mark as done (until it is), Revoke, then Reply; revoked, Unrevoke alone. */}
        <span className="spec-buttons">
          {done && !finished && !revoked && (
            <ItemButton label="Mark as done" onClick={done}>
              <Check size={14} />
            </ItemButton>
          )}
          {id !== null && !readOnly && (
            <ItemButton label={revoked ? "Unrevoke" : "Revoke"} onClick={() => void onSend(callText({ name: revoked ? "unrevoke" : "revoke", id })).catch(() => {})}>
              {revoked ? <ArchiveRestore size={14} /> : <Trash2 size={14} />}
            </ItemButton>
          )}
          {send && (
            <ItemButton label="Reply" onClick={() => setReplyOpen(true)}>
              <Pencil size={14} />
            </ItemButton>
          )}
        </span>
        {/* At its very right, down while it's closed and up while it's open; a click on it is one on its line. */}
        <ChevronDown size={12} className={clsx("spec-chevron", open && "open")} aria-hidden />
      </div>
      {item.followups.length > 0 && <Followups followups={item.followups} open={open} />}
      {item.awaiting.map((followup) => (
        <Awaiting key={followup.key} followup={followup} onSend={send} onDone={done} />
      ))}
      {/* A secret its reply waits for; replied to instead, the reply goes first, so the agent has it as it goes on. */}
      {asks.map((request) => (
        <div key={request.id} className="spec-request">
          <Answer request={request} onAnswer={onAnswer} onReply={send} />
        </div>
      ))}
      {send && replyOpen && <ReplyBar onSend={send} onClose={() => setReplyOpen(false)} />}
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
 * An item's followups (what's been put to the user about it, and what they said): shown while the item's open, as all its
 * words are, opening and closing with them; never on their own. Closed, they're there but take no room, and can't be reached.
 */
function Followups({ followups, open }: { followups: Followup[]; open: boolean }) {
  return (
    <div className={clsx("spec-followups", open && "open")} inert={!open}>
      <div className="spec-followups-list">
        {followups.map((followup) => (
          <Past key={followup.key} followup={followup} />
        ))}
      </div>
    </div>
  );
}

/** One of an item's followups, as it went: what the agent told them (its ⓘ, done or not) or drew, asked them or asked for, or what they said. */
function Past({ followup }: { followup: Followup }) {
  if (followup.kind === "visual") {
    return (
      <div className="spec-past visual">
        <Shapes size={13} className="spec-past-icon" />
        <Widget html={followup.html} />
      </div>
    );
  }
  const [Icon, text]: [LucideIcon, string] =
    followup.kind === "note"
      ? [Info, followup.text]
      : followup.kind === "options"
        ? [MessageCircleQuestion, followup.questions.map((q) => q.question).join("\n\n")]
        : followup.kind === "ask"
          ? [Hourglass, followup.message ? `**${followup.what}**\n\n${followup.message}` : followup.what]
          : followup.kind === "secret"
            ? [KeyRound, `Asked for ${followup.name}`]
            : [CornerDownRight, followup.text];
  return (
    <div className={clsx("spec-past", followup.kind === "reply" && "theirs")}>
      <Icon size={13} className="spec-past-icon" />
      <Markdown text={text} />
    </div>
  );
}

/**
 * What waits on the user about an item, each with its own way to answer: what the agent told them (dimmed, after an ⓘ), with
 * Mark as done and a line to reply on under it; its questions, on a card; what it needs from them, on a card with a line to
 * reply on.
 */
function Awaiting({ followup, onSend, onDone }: { followup: Followup; onSend?(text: string): Promise<void>; onDone?(): void }) {
  if (followup.kind === "note") {
    return (
      <>
        <div className="spec-told">
          <Info size={13} className="spec-told-icon" />
          <Markdown text={followup.text} />
        </div>
        {onSend && <ReplyBar onSend={onSend} onDone={onDone} />}
      </>
    );
  }
  if (followup.kind === "visual") {
    return (
      <>
        <div className="spec-visual">
          <Widget html={followup.html} />
        </div>
        {onSend && <ReplyBar onSend={onSend} onDone={onDone} />}
      </>
    );
  }
  if (followup.kind === "options") {
    return (
      <div className="spec-ask">
        <Questions
          questions={followup.questions}
          onAnswer={(answer) => {
            const text = answer && typeof answer === "object" ? Object.entries(answer).map(([q, a]) => `${q} ${a}`).join("\n") : "Skipped.";
            void onSend?.(text).catch(() => {});
          }}
        />
      </div>
    );
  }
  if (followup.kind !== "ask") return null;
  return <AskCard what={followup.what} message={followup.message} onSend={onSend} />;
}

/** What the agent needs from them, on a card as its questions are: in a few words, then in full (as an earlier version's has it, the few words alone), over a line to reply on. */
function AskCard({ what, message, onSend }: { what: string; message?: string; onSend?(text: string): Promise<void> }) {
  const reply = useReply(onSend);
  return (
    <div className="spec-waiting">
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
    </div>
  );
}

/**
 * A bar to reply on about an item: Enter sends what's typed (Shift+Enter is a new line). Under what the agent told them, Mark
 * as done at its left, in place of a reply. Opened by its Reply button, it closes once sent, or on Escape, or left empty.
 */
function ReplyBar({ onSend, onDone, onClose }: { onSend(text: string): Promise<void>; onDone?(): void; onClose?(): void }) {
  const reply = useReply(async (text) => {
    await onSend(text);
    onClose?.();
  });
  return (
    <div className="spec-reply">
      {onDone && (
        <button type="button" className="button spec-mark-done" onClick={onDone}>
          Mark as done
        </button>
      )}
      <ReplyField {...reply} autoFocus={!!onClose} onCancel={onClose} />
    </div>
  );
}
