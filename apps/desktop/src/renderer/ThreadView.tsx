import { useChat } from "@ai-sdk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { ChevronRight, FoldVertical, LoaderCircle, Play, Search } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import { callText, sentText } from "../shared/spec";
import { interrupted, open as workLeft, savedLog, specOf, toldText } from "../shared/specState";
import { hasSpec, type ChatMode, type RequestAnswer, type Thread, type UserRequest } from "../shared/types";
import { api, errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { chatFor, retryReply } from "./chat";
import { Composer, FileChip } from "./Composer";
import { FileLinks } from "./fileLinks";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { specFileQuery, useStableCallbacks } from "./queries";
import { RightClickMenus } from "./RightClickMenu";
import { scrollQuietly } from "./scroll";
import { SpecView, subagentsRunning, Working } from "./SpecView";
import { inputOf, isRecord, isTodo, RequestCard, running, TodoList, ToolGroup, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { showError, useErrorPopup } from "./ui/ErrorPopups";
import { Widget } from "./Widget";

type Send = (text: string, files: FileUIPart[]) => Promise<void>;

interface ThreadViewProps {
  thread: Thread;
  mode: ChatMode;
  requests: UserRequest[];
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend: Send;
  /** A spec's message, or a chat's while its reply goes: the agent takes it in between its steps. */
  onSendSpec: Send;
  onAnswer: OnAnswer;
  onRun: ((command: string) => void) | undefined;
  onOpenFile: (file: string, line: number | null) => void;
  onModelChange: (model: string) => void;
  onOpenSettings: () => void;
  suggestion: ReactNode;
  agentsRunning: number;
  since: number | undefined;
  onMakeReviewer: () => void;
}

export function ThreadView({ thread, mode, requests, onSend, onSendSpec, onAnswer, onRun, onOpenFile, onModelChange, onOpenSettings, suggestion, agentsRunning, since, onMakeReviewer }: ThreadViewProps) {
  const spec = mode === "spec";
  // Once shown, the chat and its spec each stay drawn, hidden under the other: back on one, it shows at once, as it was.
  const [drawn, setDrawn] = useState<ReadonlySet<ChatMode>>(() => new Set([mode]));
  if (!drawn.has(mode)) setDrawn(new Set([...drawn, mode]));
  const { messages, status, error: replyError, sendMessage, setMessages, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const { dropProps, dragging } = useFileDrop((added) => setFiles((current) => [...current, ...added]), setError);
  const chatScroll = useChatScroll(true, spec);
  const specScroll = useChatScroll(true, !spec);
  const replying = status === "submitted" || status === "streaming";
  const resumable = useMemo(() => spec && !replying && interrupted(thread.messages) && specOf(savedLog(thread.messages), false).some(workLeft), [spec, replying, thread.messages]);
  // A question or a secret answered still asks until its call has the answer, which comes apart from the request's going.
  const [answered, setAnswered] = useState<ReadonlyMap<string, UserRequest>>(() => new Map());
  const waiting = useMemo(() => new Map([...answered, ...requests.map((r) => [r.id, r] as const)]), [requests, answered]);
  const { answer, reply } = useStableCallbacks({
    answer: (id: string, value: RequestAnswer) => {
      const request = waiting.get(id);
      if (request && request.kind !== "approval") setAnswered((all) => new Map(all).set(id, request));
      onAnswer(id, value);
    },
    reply: (said: string) => onSendSpec(said, []),
  });
  const pinned = useMemo(() => pinnedTodo(messages), [messages]);
  const last = messages.at(-1);
  const answering = last?.role === "assistant" ? last : undefined;
  // Sent while the reply went and not taken in yet (it does between its steps): over the input box, until it is, or the reply ends.
  const queued = useMemo(() => {
    const meta = answering?.metadata;
    if (!isRecord(meta) || typeof meta.from !== "number") return [];
    const taken = new Set(answering?.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
    return savedLog(thread.messages).slice(meta.from).filter((m) => m.role === "user" && !taken.has(m.id));
  }, [answering, thread]);
  const lastPart = answering?.parts.at(-1);
  // Not while text streams in, or a tool shows its own.
  const thinking = replying && !(lastPart?.type === "text" && lastPart.text) && !(lastPart && isToolUIPart(lastPart) && running(lastPart));
  useErrorPopup(replyError, "Couldn’t finish the reply", () => retryReply(thread));
  const sending = async (send: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await send();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (typed: string) => {
    const compact = !spec && typed.trim() === "/compact" && files.length === 0;
    const steer = spec || replying;
    let sent = typed;
    await sending(async () => {
      if (!compact) {
        // Numbered here as the main process numbers it, to show as it's saved until the reply's in.
        if (!steer) sent = sentText(typed, thread.messages);
        return (steer ? onSendSpec : onSend)(sent, files);
      }
      const made = await api.compactChat(thread.id);
      setMessages([...messages, { id: made.id, role: made.role, parts: made.parts ?? [] }]);
    });
    void (spec ? specScroll : chatScroll).scrollToBottom();
    if (compact) return;
    // Not files dropped while it was sending.
    setFiles((current) => current.filter((f) => !files.includes(f)));
    if (steer) return;
    // As saved: after what was sent while the reply went (stopped before it took those in).
    if (queued.length > 0) setMessages(savedLog(thread.messages));
    void sendMessage({ text: sent, files });
  };
  const keepGoing = () => void sending(() => onSendSpec(callText({ name: "keep going" }), [])).catch(() => {});
  const resume = (
    <button type="button" className="pr-suggestion" data-kind="resume" disabled={busy} onClick={keepGoing}>
      <Play size={13} />
      <span className="label">Resume</span>
    </button>
  );
  const pane = (shown: boolean, scroll: ChatScroll, children: ReactNode) => (
    <div className="messages" ref={scroll.scrollRef} hidden={!shown}>
      <RightClickMenus>
        <div className="messages-inner" ref={scroll.contentRef}>
          <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
            {children}
          </FileLinks>
        </div>
      </RightClickMenus>
    </div>
  );
  return (
    <div className="thread" data-chat={thread.id} {...dropProps}>
      {drawn.has("legacy") &&
        pane(
          !spec,
          chatScroll,
          <>
            {thread.role === "reviewer" && <p className="reviewer-hint"><Search size={14} /> Reviewer agents run after other agents finish</p>}
            {!spec && hasSpec(thread) && <SpecNote threadId={thread.id} reviewer={thread.role === "reviewer"} />}
            {thread.role === "agent" && thread.messages.length === 0 && (
              <button type="button" className="make-reviewer" onClick={onMakeReviewer}>
                <Search size={14} /> Make it a reviewer agent, to review the work once the other agents finish
              </button>
            )}
            <MessageList messages={messages} waiting={waiting} onAnswer={answer} onReply={reply} onRun={onRun} pinned={pinned?.toolCallId ?? null} />
            {requests
              .filter((r) => !messages.some((m) => m.parts.some((p) => isToolUIPart(p) && p.toolCallId === r.id)))
              .map((r) => <RequestCard key={r.id} request={r} onAnswer={onAnswer} />)}
            {thinking && <LoaderCircle size={16} className="spin reply-pending" />}
            {agentsRunning > 0 && <p className="agents-running"><LoaderCircle size={12} className="spin" />{subagentsRunning(agentsRunning)}</p>}
          </>,
        )}
      {drawn.has("spec") &&
        pane(
          spec,
          specScroll,
          <>
            <SpecView thread={thread} messages={messages} replying={replying} requests={requests} onAnswer={onAnswer} onSend={reply} />
            <Working replying={replying} reply={replying ? answering : undefined} since={since} requests={requests} agents={agentsRunning} />
          </>,
        )}
      <PinnedPlan part={pinned} hidden={spec} />
      {queued.length > 0 && (
        <div className="queued" hidden={spec}>
          <div className="queued-inner">{queued.map((m) => <MessageItem key={m.id} message={m} waiting={noWaiting} onAnswer={noAnswer} pinned={null} />)}</div>
        </div>
      )}
      <div className="thread-composer">
        <Composer
          placeholder={spec ? "Add to the spec" : "Reply"}
          text={text}
          onTextChange={setText}
          busy={busy}
          onStop={replying ? () => void stop() : undefined}
          files={files}
          onRemoveFile={(file) => setFiles((current) => current.filter((f) => f !== file))}
          dropping={dragging}
          suggestion={resumable ? resume : suggestion}
          error={error}
          onClearError={() => setError(null)}
          onSubmit={submit}
          trailing={<><ModelPicker value={thread.model ?? ""} onChange={onModelChange} onOpenSettings={onOpenSettings} /><PermissionPicker /></>}
        />
      </div>
    </div>
  );
}

type ChatScroll = ReturnType<typeof useChatScroll>;

/**
 * A chat's scrolling: at its bottom as it grows, unless the user scrolls up; there before it's first drawn, once `ready`. The
 * library's first scroll, and its keeping up as the chat grows, come a frame late and wait while a mouse button is down (as it
 * is while a tab is pressed): this keeps up in the frame the chat changes, before the library's observer (made after this one)
 * looks. What the user opens or closes stays where it is: the chat keeps to its bottom only if it was there. While `hidden`,
 * neither looks: shown again, it's where it was, or at its bottom.
 */
export function useChatScroll(ready: boolean, hidden = false) {
  const { scrollRef, contentRef: stickTo, state, stopScroll, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });
  const opened = useRef(false);
  /** The user opened or closed something in the chat, this frame or the last. */
  const toggled = useRef(false);
  const [follow] = useState(
    () =>
      new ResizeObserver(() => {
        const scroll = scrollRef.current;
        if (!scroll || selecting(scroll)) return;
        if (toggled.current && state.targetScrollTop - scroll.scrollTop > 1) return stopScroll();
        if (toggled.current && !state.isAtBottom) void scrollToBottom("instant");
        // At its bottom, or past where the library keeps it (a pixel short of the end), which it would scroll back to.
        if (state.isAtBottom || scroll.scrollTop > state.targetScrollTop) scrollQuietly(scroll, state.calculatedTargetScrollTop);
      }),
  );
  useEffect(() => {
    const scroll = scrollRef.current;
    const toggle = (event: MouseEvent) => {
      // What opens and closes in the chat, not a menu's button.
      if (!(event.target instanceof Element) || !event.target.closest("[aria-expanded]:not([aria-haspopup])")) return;
      toggled.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (toggled.current = false)));
    };
    scroll?.addEventListener("click", toggle);
    return () => scroll?.removeEventListener("click", toggle);
  }, [scrollRef, hidden]); // `hidden`: a view's box is only there once it's first shown.
  const content = useRef<HTMLElement | null>(null);
  const hiddenNow = useRef(hidden);
  const follows = useCallback(() => {
    const shown = hiddenNow.current ? null : content.current;
    follow.disconnect();
    if (shown) follow.observe(shown);
    stickTo(shown);
  }, [follow, stickTo]);
  const contentRef = useCallback(
    (element: HTMLElement | null) => {
      content.current = element;
      follows();
    },
    [follows],
  );
  useLayoutEffect(() => {
    if (hiddenNow.current === hidden) return;
    hiddenNow.current = hidden;
    follows();
  }, [hidden, follows]);
  // Its own box, which the library doesn't follow: made shorter or taller (the window, the input box), at its bottom, it stays there.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    const resized = new ResizeObserver(() => {
      if (state.isAtBottom && !selecting(scroll)) scrollQuietly(scroll, state.calculatedTargetScrollTop);
    });
    resized.observe(scroll);
    return () => resized.disconnect();
  }, [scrollRef, hidden, state]);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!ready || opened.current || !scroll) return;
    opened.current = true;
    scrollQuietly(scroll, state.calculatedTargetScrollTop);
  }, [ready, scrollRef, state, hidden]);
  return { scrollRef, contentRef, scrollToBottom };
}

/** A mouse button is down over a selection the chat moving would change (as the library sees it). */
let mouseDown = false;
document.addEventListener("mousedown", () => (mouseDown = true));
document.addEventListener("mouseup", () => (mouseDown = false));
document.addEventListener("click", () => (mouseDown = false));
function selecting(scroll: HTMLElement): boolean {
  const selection = mouseDown ? getSelection() : null;
  const within = selection?.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null;
  return !!within && (within.contains(scroll) || scroll.contains(within));
}

/** Atop a chat (chat mode): its spec, written in where it is, saved once left; while it's written in, the file's changes don't overwrite it. */
function SpecNote({ threadId, reviewer }: { threadId: string; reviewer: boolean }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const query = specFileQuery(threadId);
  const spec = useQuery({ ...query, refetchOnWindowFocus: true, refetchInterval: draft === null ? 2000 : false }).data;
  const text = spec?.text.trimEnd() ?? "";
  const leave = () => {
    if (spec && draft !== null && draft.trimEnd() !== text) {
      client.setQueryData(query.queryKey, { ...spec, text: `${draft.trimEnd()}\n` });
      void api.saveSpecFile(threadId, draft).catch((err: unknown) => showError("Couldn’t save the spec", err));
    }
    setDraft(null);
  };
  return (
    <textarea
      className="spec-note"
      aria-label={reviewer ? "Instructions" : "Spec"}
      placeholder={reviewer ? "Check that …" : "What it should do"}
      readOnly={!spec}
      value={draft ?? text}
      onFocus={() => setDraft(text)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={leave}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Leaves it, saved; the chat stays.
        e.stopPropagation();
        e.currentTarget.blur();
      }}
    />
  );
}

const noAnswer = () => {};
const noWaiting: ReadonlyMap<string, UserRequest> = new Map();

function Compacted({ data }: { data: unknown }) {
  return (
    <Collapsible.Root className="compacted">
      <Collapsible.Trigger className="tool-call-head">
        <FoldVertical size={13} />
        <span className="tool-call-title">Compacted</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Content className="compacted-summary">
        <Markdown text={isRecord(data) && typeof data.summary === "string" ? data.summary : ""} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

const withTodos = new WeakMap<UIMessage, boolean>();
/** Read once a message: a chat's messages stay the same objects as it grows. */
function hasTodo(m: UIMessage): boolean {
  const has = withTodos.get(m) ?? (m.role === "assistant" && m.parts.some((part) => isToolUIPart(part) && isTodo(part)));
  withTodos.set(m, has);
  return has;
}

/** The latest checklist, while it's the latest exchange's, to pin under the chat. */
export function pinnedTodo(messages: UIMessage[]): Part | null {
  for (const m of [...messages].reverse()) {
    if (m.role === "user") return null;
    for (const part of [...m.parts].reverse()) {
      if (part.type === "steering-message") return null;
      if (isToolUIPart(part) && isTodo(part)) return part;
    }
  }
  return null;
}

export function PinnedPlan({ part, hidden }: { part: Part | null; hidden?: boolean }) {
  return part && <div className="pinned-plan" hidden={hidden}><TodoList part={part} pinned /></div>;
}

interface ItemProps {
  message: UIMessage;
  waiting: ReadonlyMap<string, UserRequest>;
  onAnswer: OnAnswer;
  onReply?: Reply | undefined;
  onRun?: ((command: string) => void) | undefined;
  /** The checklist pinned under the chat (its call's ID): not drawn where it was written too. */
  pinned: string | null;
}

export function MessageList({ messages, waiting = noWaiting, onAnswer = noAnswer, pinned = null, ...props }: Omit<Partial<ItemProps>, "message"> & { messages: UIMessage[] }) {
  // Only messages with a checklist are told which is pinned: the others aren't drawn again when it changes.
  return messages.flatMap(steered).map((m) => <MessageItem key={m.id} message={m} waiting={waiting} onAnswer={onAnswer} pinned={hasTodo(m) ? pinned : null} {...props} />);
}

/** A reply as the turns it was: messages the user added while it ran (spec mode's) where it took them in, between its steps. */
function steered(m: UIMessage): UIMessage[] {
  if (m.role !== "assistant" || !m.parts.some((part) => part.type === "steering-message")) return [m];
  const out: UIMessage[] = [];
  for (const part of m.parts) {
    const last = out.at(-1);
    if (part.type === "steering-message") out.push({ id: part.id, role: "user", parts: part.parts });
    else if (last?.role === "assistant") last.parts.push(part);
    else out.push({ ...m, id: `${m.id}-${out.length}`, parts: [part] });
  }
  return out;
}

const MessageItem = memo(function MessageItem({ message: m, waiting, onAnswer, onReply, onRun, pinned }: ItemProps) {
  if (m.role === "user") {
    const files = m.parts.filter((part) => part.type === "file");
    // As typed: its number (what the agent goes by) not shown; files alone, with no words, no bubble.
    const text = m.parts.map((part) => (part.type === "text" ? part.text : "")).join("").replace(/^\[(?:text )?\d+\] ?/, "");
    return (
      <>
        {files.length > 0 && <div className="message-files">{files.map((file, i) => <FileChip key={i} file={file} />)}</div>}
        {text && <div className="message">{text}</div>}
      </>
    );
  }
  // Text, checklists, visuals, where the chat was compacted; other tool calls in a row, one group. Steps and reasoning don't show.
  const shown: ReactNode[] = [];
  let calls: Part[] = [];
  const show = (node?: ReactNode) => {
    const first = calls.at(0);
    if (first) shown.push(<ToolGroup key={first.toolCallId} calls={calls} waiting={waiting} onAnswer={onAnswer} onReply={onReply} />);
    calls = [];
    if (node) shown.push(node);
  };
  for (const [i, part] of m.parts.entries()) {
    if (!isToolUIPart(part)) {
      if (part.type === "text" && part.text) show(<Markdown key={`text-${i}`} text={part.text} onRun={onRun} />);
      if (part.type === "data-compaction") show(<Compacted key={`compaction-${i}`} data={part.data} />);
      continue;
    }
    const name = getToolName(part);
    const { html } = inputOf(part);
    const told = toldText(part);
    if (name === "tell_user" ? !told : part.toolCallId === pinned) continue;
    if (told) show(<Markdown key={`told-${i}`} text={told} onRun={onRun} />);
    // A visual the agent drew, once it's all there (while it's written, its call's line).
    else if (name === "show_widget" && typeof html === "string" && part.state !== "input-streaming" && part.state !== "output-error")
      show(<Widget key={part.toolCallId} html={html} />);
    else if (isTodo(part)) show(<TodoList key={part.toolCallId} part={part} />);
    else calls.push(part);
  }
  show();
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it.
  return shown.length > 0 ? <div className="reply">{shown}</div> : null;
});
