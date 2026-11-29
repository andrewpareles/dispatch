import { getToolName, isToolUIPart, type UIMessage } from "ai";
import clsx from "clsx";
import { Check, ChevronRight, CirclePause, CircleSlash, LoaderCircle, Pause, Play, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { parseSpec, weave } from "../shared/spec";
import type { Question, RequestAnswer, Thread, UserRequest } from "../shared/types";
import { messageText } from "./chat";
import { Markdown } from "./Markdown";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import { MessageList } from "./ThreadView";
import { Questions, RequestCard, toldText, ToolCall, type Part } from "./ToolCall";
import { Tip } from "./Tip";
import "./SpecView.css";

/**
 * - queued: not started yet, or sent back to
 * - working: the agent said it's on it
 * - waiting: the agent waits on the user for it
 * - paused: the user paused it
 * - stopped: the agent was on it, and no reply is going
 * - done
 * - revoked: the user dropped it
 */
type ItemState = "queued" | "working" | "waiting" | "paused" | "stopped" | "done" | "revoked";

/** What the agent put to the user about an item: something it told them, questions, or what it waits on them for. */
type Shown =
  | { kind: "note"; key: string; text: string }
  | { kind: "questions"; key: string; questions: Question[] }
  | { kind: "waiting"; key: string; what: string };

/** Questions the agent asked, or what it waited for, with the user's answers: as Full response shows them. */
interface Answered {
  key: string;
  pairs: { asked: string; answer: string }[];
}

/** Something that went on in the chat, as Full response shows it: a reply's parts, a reply of the user's, or questions answered. */
type Entry = UIMessage | Answered;

/** An item as the spec shows it, read from the chat. */
interface Item {
  key: string;
  /** Its number; null for a message written outside spec mode. */
  id: number | null;
  text: string;
  state: ItemState;
  /** Under it: the latest thing the agent put to the user about it by its number (questions or a wait over what it told them after), until they reply about it. */
  shown: Shown | null;
}

type Piece = UIMessage["parts"][number];

/** How an earlier version went on with an item, before the item's words. */
const RESUMED = "Go on with this, from where you stopped:\n\n";

const asks = (part: Piece | undefined) => !!part && isToolUIPart(part) && (getToolName(part) === "ask_user" || getToolName(part) === "wait_for_user");

/** A part of a reply (the message `key`), into Full response; what it asked, on its own rather than among its other tool calls, so its answers can take its place. */
function addPart(full: Entry[], key: string, part: Piece) {
  const last = full.at(-1);
  if (last && "role" in last && last.role === "assistant" && !asks(part) && !asks(last.parts.at(-1))) last.parts.push(part);
  else full.push({ id: `${key}-${full.length}`, role: "assistant", parts: [part] });
}

/**
 * What was asked and answered, from what showed and the user's reply: each question with its answer
 * if the reply has one for each (answering here sends "question answer", a line each), or else all
 * of them with the reply.
 */
function answered(shown: Exclude<Shown, { kind: "note" }>, reply: string): Answered["pairs"] {
  if (shown.kind === "waiting") return [{ asked: shown.what, answer: reply }];
  const lines = reply.split("\n");
  const answers = shown.questions.map((q) => lines.find((line) => line.startsWith(`${q.question} `))?.slice(q.question.length + 1));
  if (answers.every((a) => a !== undefined)) return shown.questions.map((q, i) => ({ asked: q.question, answer: answers[i] as string }));
  return [{ asked: shown.questions.map((q) => q.question).join("\n"), answer: reply }];
}

/** What the user replied about an item, in Full response. */
const said = (m: UIMessage, text: string): UIMessage => ({ id: m.id, role: "user", parts: [{ type: "text", text }] });

/** What an item's state shows: done, paused and revoked as such; the rest are in the works while a reply's going, and show nothing while none is. */
function stateShown(state: ItemState, replying: boolean): { icon: LucideIcon; label: string } | null {
  if (state === "done") return { icon: Check, label: "Done" };
  if (state === "paused") return { icon: CirclePause, label: "Paused" };
  if (state === "revoked") return { icon: CircleSlash, label: "Revoked" };
  return replying ? { icon: LoaderCircle, label: "Working on it" } : null;
}

const ended = (item: Item) => item.state === "done" || item.state === "revoked";

/** The chat as saved, with the reply going or just ended (`live`) if it isn't saved yet, which took in the messages added as it ran where it did (see `weave`). */
function logOf(thread: Thread, live: UIMessage | null): UIMessage[] {
  const saved: UIMessage[] = thread.messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
  const from = (live?.metadata as { from?: number } | undefined)?.from;
  // Saved already (in pieces, if it took messages in): as saved.
  if (!live || from === undefined || saved.some((m) => m.id === live.id || m.id.startsWith(`${live.id}-`))) return saved;
  const woven = weave(saved.slice(from), live.parts).map((piece, i): UIMessage => ("user" in piece ? piece.user : { id: `${live.id}-${i}`, role: "assistant", parts: piece.parts }));
  return [...saved.slice(0, from), ...woven];
}

/**
 * The spec's items, from the chat: each "[n] …" message one, and what's become of it, from what
 * the user did with it ("[pause n]", "[resume n]", "[revoke n]", "[response n] …") and what the
 * agent's tools said about it by its number (item_status, tell_user, ask_user, wait_for_user).
 * And the chat, one for all of them, as Full response shows it: what the agent did, what it told
 * and asked the user once that's no longer under an item, and what the user replied.
 */
function specOf(log: UIMessage[], replying: boolean): { items: Item[]; full: Entry[] } {
  const items: Item[] = [];
  const byId = new Map<number, Item>();
  let full: Entry[] = [];
  // The newest item with no number: what "[response] …" is about. And while the agent replies to it, that one.
  let unnumbered: Item | null = null;
  let answering: Item | null = null;
  for (const m of log) {
    if (m.role === "user") {
      const text = messageText(m);
      const spec = parseSpec(text);
      if (!spec) {
        // Written outside spec mode: the replies after it are to it. The chat went on past those
        // before it: none waits on the user any more.
        for (const item of items) if (item.id === null && item.state === "waiting") item.state = "done";
        // An earlier version going on with an item: that item, and in Full response.
        const resumed = text.startsWith(RESUMED) ? items.filter((i) => i.id === null && i.text === text.slice(RESUMED.length)).at(-1) : undefined;
        if (resumed) {
          resumed.state = "stopped";
          resumed.shown = null;
          full.push(said(m, text));
        } else items.push({ key: m.id, id: null, text, state: "stopped", shown: null });
        answering = unnumbered = resumed ?? (items.at(-1) as Item);
        continue;
      }
      answering = null;
      if (spec.kind === "item") {
        const item: Item = { key: m.id, id: spec.id, text: spec.text, state: "queued", shown: null };
        items.push(item);
        byId.set(spec.id, item);
        continue;
      }
      const item = spec.id === null ? unnumbered : byId.get(spec.id);
      if (!item) continue;
      if (spec.kind === "response") {
        // Replied to: what showed under it is in Full response now; questions or a wait there, with the reply as the answer.
        const shown = item.shown;
        item.shown = null;
        if (shown && shown.kind !== "note") {
          const qa: Answered = { key: shown.key, pairs: answered(shown, spec.text) };
          const at = full.findIndex((e) => "role" in e && e.parts.some((part) => isToolUIPart(part) && part.toolCallId === shown.key));
          if (at >= 0) full[at] = qa;
          else full.push(qa);
        } else full.push(said(m, spec.text));
        if (item.state === "waiting") item.state = "queued";
      } else if (spec.action === "resume") {
        if (item.state === "paused" || item.state === "stopped") item.state = "queued";
      } else if (!ended(item)) item.state = spec.action === "pause" ? "paused" : "revoked";
      continue;
    }
    for (const part of m.parts) {
      if (isToolUIPart(part)) {
        const name = getToolName(part);
        const input = (part.input ?? {}) as { id?: unknown; status?: unknown; questions?: unknown; awaiting?: unknown };
        // The item it's about, by its number: what it says about one shows under it, and nothing else does. Said with
        // none in a reply to a message with no number, it's about that message.
        const item = typeof input.id === "number" ? byId.get(input.id) : (answering ?? undefined);
        if (name === "item_status") {
          if (!item || item.state === "revoked" || part.state === "input-streaming") continue;
          if (input.status === "working") item.state = "working";
          else if (input.status === "done") item.state = "done";
          continue;
        }
        // Answered in its own card (asked in a chat, not a spec): the questions with their answers.
        const answers = name === "ask_user" && part.state === "output-available" ? (part.output as { answers?: unknown } | undefined)?.answers : undefined;
        if (answers && typeof answers === "object") {
          full.push({ key: part.toolCallId, pairs: Object.entries(answers).map(([asked, answer]) => ({ asked, answer: String(answer) })) });
          continue;
        }
        if (name === "tell_user" && item) {
          const text = toldText(part);
          if (!text) continue;
          // Shown, unless questions or a wait are: those are what they're to answer.
          if (item.shown?.kind !== "questions" && item.shown?.kind !== "waiting") item.shown = { kind: "note", key: part.toolCallId, text };
        } else if ((name === "ask_user" || name === "wait_for_user") && part.state !== "input-streaming") {
          // Questions asked in a chat, not a spec, wait for their answers in a card of their own, below the items: answering
          // them there answers the call itself, as the chat does.
          const pending = name === "ask_user" && typeof input.id !== "number" && part.state === "input-available";
          if (item && !ended(item)) {
            if (name === "ask_user" && Array.isArray(input.questions) && !pending) item.shown = { kind: "questions", key: part.toolCallId, questions: input.questions as Question[] };
            if (name === "wait_for_user" && typeof input.awaiting === "string") item.shown = { kind: "waiting", key: part.toolCallId, what: input.awaiting };
            item.state = "waiting";
          }
        }
      }
      // What shows of it (not its steps' starts, say), so Full response never opens on nothing.
      if (isToolUIPart(part) || (part.type === "text" && part.text)) addPart(full, m.id, part);
    }
    // A reply to a message with no number: done with it, once it's read, unless it waits on the user.
    if (answering && answering.state !== "waiting") answering.state = "done";
  }
  // What shows under an item isn't in Full response too, until the user replies about it.
  const shown = new Set(items.flatMap((item) => (item.shown ? [item.shown.key] : [])));
  full = full.flatMap((e): Entry[] => {
    if (!("role" in e)) return [e];
    const parts = e.parts.filter((part) => !(isToolUIPart(part) && shown.has(part.toolCallId)));
    return parts.length > 0 ? [{ ...e, parts }] : [];
  });
  // Left working with no reply going: stopped.
  if (!replying) for (const item of items) if (item.state === "working") item.state = "stopped";
  return { items, full };
}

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
  const calls = useMemo(() => new Map(log.flatMap((m) => (m.role === "assistant" ? m.parts.filter(isToolUIPart) : [])).map((part) => [part.toolCallId, part as Part])), [log]);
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
  const state = stateShown(item.state, replying);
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
      <button type="button" className="row-button" aria-label={label} onClick={onClick}>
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
