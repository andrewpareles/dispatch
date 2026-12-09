import { useChat } from "@ai-sdk/react";
import { useQuery } from "@tanstack/react-query";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { BookOpen, ChevronRight, FoldVertical, LoaderCircle, Play, ScrollText } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { ChatMode, RequestAnswer, Thread, UserRequest } from "../shared/types";
import type { MainTab } from "./ChatTabs";
import { api, errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { callText, sentText } from "../shared/spec";
import { interrupted, open as workLeft, savedLog, specOf } from "../shared/specState";
import { chatFor, messageText, retryReply, uiMessages } from "./chat";
import { ErrorNote } from "./ErrorNote";
import { scrollQuietly } from "./scroll";
import { Composer, FileChip } from "./Composer";
import { FileLinks } from "./fileLinks";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { RightClickMenus } from "./RightClickMenu";
import { instructionsQuery, useStableCallbacks } from "./queries";
import { SpecView } from "./SpecView";
import { FIND_TESTS, TestsView } from "./TestsView";
import { RequestCard, TODO_TOOLS, TodoList, toldText, ToolGroup, type Part } from "./ToolCall";
import { Widget } from "./Widget";
import { Working } from "./Working";

interface ThreadViewProps {
  thread: Thread;
  /** How it shows: as a conversation (legacy), or as a spec. */
  mode: ChatMode;
  /** What shows over the input: the chat, or its worktree's tests. */
  tab: MainTab;
  /** Shows the chat as its spec, on its Spec tab (what Refresh sends shows there). */
  onSpec(): void;
  /** Tool calls in this chat waiting for the user. */
  requests: UserRequest[];
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend(text: string, files: FileUIPart[]): Promise<void>;
  /** In spec mode: the user's words as a new item of the chat's spec, or an action on one or a reply to it; the agent gets it as soon as it can. */
  onSendSpec(text: string, files: FileUIPart[]): Promise<void>;
  onAnswer(id: string, answer: RequestAnswer): void;
  /** Runs a command from a reply in this chat's terminal; none without a folder. */
  onRun?(command: string): void;
  /** Opens a file a reply linked, beside the chat. */
  onOpenFile(file: string, line: number | null): void;
  /** This chat's replies come from `model` from now on. */
  onModelChange(model: string): void;
  onOpenSettings(): void;
  /** Floats over the input box: the task's next step. */
  suggestion?: ReactNode;
  /** In the input box, left of Send: the task's eye. */
  beside?: ReactNode;
  /** A task's chat: how many of its branches' agents are working, in the background, shown under the chat or its spec. */
  agentsRunning?: number;
  /** When the chat's reply going began (ms since the epoch): under its spec, how long it's been going. */
  since?: number;
}

export function ThreadView({ thread, mode, tab, onSpec, requests, onSend, onSendSpec, onAnswer, onRun, onOpenFile, onModelChange, onOpenSettings, suggestion, beside, agentsRunning = 0, since }: ThreadViewProps) {
  // Rather than the conversation: on the Tests tab, the worktree's test suites, with how each went when the agent last ran
  // them; in spec mode, what the user asked for, with how far the agent's got with each.
  const tests = tab === "tests";
  /** The chat's shown as a spec (under its tests too). The input box sends a spec's items, but on Tests. */
  const specChat = mode === "spec";
  const spec = !tests && specChat;
  // Once it's shown, the chat's kept, hidden, as it was and where it was scrolled, under its tests or its spec, and its
  // spec under its tests or the chat: back on it, it shows at once, not drawn again.
  const talk = !tests && !specChat;
  const talkShown = useRef(talk);
  if (talk) talkShown.current = true;
  const specShown = useRef(spec);
  if (spec) specShown.current = true;
  // The tests', each time they show, where they were scrolled when they last did.
  const testsTop = useRef(0);
  const testsScroll = useCallback((scroll: HTMLDivElement | null) => void (scroll && scrollQuietly(scroll, testsTop.current)), []);
  // The instructions' line, opened or closed over the chat, its spec or its tests, is so over all three.
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const { messages, status, error: replyError, sendMessage, setMessages, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Files going with the next message, dropped anywhere on the chat.
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const { dropProps, dragging } = useFileDrop((added) => setFiles((current) => [...current, ...added]), setError);
  // Opens at the bottom and stays there as a reply grows, unless the user scrolls up.
  const talkScroll = useChatScroll(true, !talk);
  const specScroll = useChatScroll(true, !spec);
  // Down to the end of what's shown, as a message goes: the spec's, or the chat's.
  const scrollToBottom = () => (spec ? specScroll : talkScroll).scrollToBottom();
  const replying = status === "submitted" || status === "streaming";
  // A spec with work left and no reply going, its last cut short (the user stopped it, say; not one the agent ended): Resume,
  // over the input box, has the agent keep going.
  const resumable = useMemo(
    () => spec && !replying && interrupted(thread.messages) && specOf(savedLog(thread.messages), false).some(workLeft),
    [spec, replying, thread.messages],
  );

  // A question or a secret answered still asks until its call has the answer (which comes apart from the request's going): the card goes straight to the call's line.
  const [answered, setAnswered] = useState<ReadonlyMap<string, UserRequest>>(() => new Map());
  const waiting = useMemo(() => new Map([...answered, ...requests.map((r) => [r.id, r] as const)]), [requests, answered]);
  const { answer, reply } = useStableCallbacks({
    answer: (id: string, value: RequestAnswer) => {
      const request = waiting.get(id);
      if (request && request.kind !== "approval") setAnswered((all) => new Map(all).set(id, request));
      onAnswer(id, value);
    },
    // Said on a card (a secret's, in place of the secret): to the reply that waits on it, between its steps, as a message sent while it goes is.
    reply: (text: string) => onSendSpec(text, []),
  });
  const shownCalls = new Set(messages.flatMap((m) => m.parts.flatMap((p) => (isToolUIPart(p) ? [p.toolCallId] : []))));
  // The plan the agent keeps for what the user asked last: under the chat, over the input box.
  const pinned = useMemo(() => pinnedTodo(messages), [messages]);
  // What the user sent while the reply went that it hasn't taken in (it does between its steps): over the input box, apart
  // from the chat, until it does; or, if it ends first, until they get a reply of their own.
  const queued = useMemo(() => {
    const live = messages.at(-1);
    const from = live?.role === "assistant" ? (live.metadata as { from?: number } | undefined)?.from : undefined;
    if (!live || from === undefined) return [];
    const taken = new Set(live.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : [])));
    return uiMessages(thread)
      .slice(from)
      .filter((m) => m.role === "user" && !taken.has(m.id));
  }, [messages, thread]);
  // The reply going, as far as it's got.
  const live = replying && messages.at(-1)?.role === "assistant" ? messages.at(-1) : undefined;
  // A spinner while the model is thinking: not while text streams in, or a tool shows its own.
  const lastPart = messages.at(-1)?.role === "assistant" ? messages.at(-1)?.parts.at(-1) : undefined;
  const thinking =
    replying &&
    !(lastPart?.type === "text" && lastPart.text) &&
    !(lastPart && isToolUIPart(lastPart) && (lastPart.state === "input-streaming" || lastPart.state === "input-available"));

  // In a chat, its instruction files, beside its whole system prompt; in a spec and its tests, as its system prompt: all of it that's the user's.
  const instructions = (label: InstructionsLabel) =>
    thread.worktreePath && <InstructionsCard worktree={thread.worktreePath} label={label} open={instructionsOpen} onOpenChange={setInstructionsOpen} />;
  // Under the chat, or its spec: why the reply failed, with Retry.
  const under = replyError && (
    <ErrorNote className="reply-failed" onRetry={() => retryReply(thread)}>
      {replyError.message}
    </ErrorNote>
  );
  return (
    <div className="thread" {...dropProps}>
      {tests && (
        <div className="messages" ref={testsScroll} onScroll={(e) => (testsTop.current = e.currentTarget.scrollTop)}>
          {/* One right-click menu for the suites' file links and the tool calls waiting. */}
          <RightClickMenus>
            <div className="messages-inner">
              {instructions("System prompt")}
              <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
                <TestsView
                  worktree={thread.worktreePath}
                  messages={messages}
                  requests={requests}
                  onAnswer={onAnswer}
                  // An item of its spec, which shows, where it's seen going out and answered: once it's in it, not a moment before.
                  onRefresh={() => void onSendSpec(FIND_TESTS, []).then(onSpec, (err: unknown) => setError(errorMessage(err)))}
                  busy={replying}
                />
              </FileLinks>
            </div>
          </RightClickMenus>
        </div>
      )}
      {talkShown.current && (
        <div className="messages" ref={talkScroll.scrollRef} hidden={!talk}>
          {/* One right-click menu for the chat's file links and tool calls. */}
          <RightClickMenus>
            <div className="messages-inner" ref={talkScroll.contentRef}>
              <SystemPromptCard threadId={thread.id} />
              {instructions("Instructions")}
              <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
                <MessageList messages={messages} waiting={waiting} onAnswer={answer} onReply={reply} onRun={onRun} pinned={pinned?.toolCallId ?? null} />
              </FileLinks>
              {requests
                .filter((r) => !shownCalls.has(r.id))
                .map((r) => (
                  <RequestCard key={r.id} request={r} onAnswer={onAnswer} />
                ))}
              {thinking && <LoaderCircle size={16} className="spin reply-pending" />}
              {/* Its subagents and its branches' agents working, in the background. */}
              {agentsRunning > 0 && (
                <p className="agents-running">
                  <LoaderCircle size={12} className="spin" />
                  {agentsRunning === 1 ? "1 subagent running" : `${agentsRunning} subagents running`}
                </p>
              )}
              {under}
            </div>
          </RightClickMenus>
        </div>
      )}
      {specShown.current && (
        <div className="messages" ref={specScroll.scrollRef} hidden={!spec}>
          <RightClickMenus>
            <div className="messages-inner" ref={specScroll.contentRef}>
              {instructions("System prompt")}
              <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
                <SpecView thread={thread} messages={messages} replying={replying} requests={requests} onAnswer={onAnswer} onSend={(text) => onSendSpec(text, [])} />
              </FileLinks>
              <Working replying={replying} reply={live} since={since} requests={requests} agents={agentsRunning} />
              {under}
            </div>
          </RightClickMenus>
        </div>
      )}
      <PinnedPlan part={pinned} hidden={!talk} />
      {queued.length > 0 && (
        <div className="queued" hidden={!talk}>
          <div className="queued-inner">
            {queued.map((m) => (
              <MessageItem key={m.id} message={m} onAnswer={noAnswer} pinned={null} />
            ))}
          </div>
        </div>
      )}
      <div className="thread-composer">
        <Composer
          placeholder={spec ? "Add to the spec" : tests ? "Ask about the tests" : "Reply"}
          busy={busy}
          onStop={replying ? () => void stop() : undefined}
          files={files}
          onRemoveFile={(file) => setFiles((current) => current.filter((f) => f !== file))}
          dropping={dragging}
          suggestion={
            resumable ? (
              <button
                type="button"
                className="pr-suggestion"
                data-kind="resume"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setError(null);
                  void onSendSpec(callText({ name: "keep going" }), [])
                    .catch((err: unknown) => setError(errorMessage(err)))
                    .finally(() => setBusy(false));
                }}
              >
                <Play size={13} />
                <span className="label">Resume</span>
              </button>
            ) : (
              suggestion
            )
          }
          beside={beside}
          error={error}
          onClearError={() => setError(null)}
          onSubmit={async (text) => {
            // While its reply goes, a chat's message goes to it between its steps, as a spec's do.
            const queue = !spec && replying;
            setBusy(true);
            setError(null);
            // /compact: the chat compacted now (see compaction.ts in the main process), shown where it was.
            if (!spec && text.trim() === "/compact" && files.length === 0) {
              try {
                const made = await api.compactChat(thread.id);
                setMessages([...messages, { id: made.id, role: made.role, parts: made.parts ?? [] }]);
                void scrollToBottom();
              } catch (err) {
                setError(errorMessage(err));
                throw err;
              } finally {
                setBusy(false);
              }
              return;
            }
            // A chat's, numbered here as the main process numbers it, to show as it's saved until the reply's in.
            let sent = text;
            try {
              if (!spec && !queue) sent = sentText(text, thread.messages);
              await (spec || queue ? onSendSpec : onSend)(sent, files);
            } catch (err) {
              setError(errorMessage(err));
              throw err;
            } finally {
              setBusy(false);
            }
            // Not files dropped while it was sending.
            setFiles((current) => current.filter((f) => !files.includes(f)));
            void scrollToBottom(); // a new message brings the view back down
            // A spec's message reaches the agent from the main process: in the reply going, or one of its own; so does one
            // sent while the reply goes. Else, as saved; after what was sent while the reply went (stopped before it took
            // those in), as saved, in the chat now.
            if (spec || queue) return;
            if (queued.length > 0) setMessages(uiMessages(thread));
            void sendMessage({ text: sent, files });
          }}
          trailing={
            <>
              <ModelPicker value={thread.model} onChange={onModelChange} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
        />
      </div>
    </div>
  );
}

/**
 * A chat's scrolling: it stays at the bottom as the chat grows, unless the user scrolls up, and
 * opens there before it's first drawn, once `ready` (its messages are in). The library's own
 * first scroll comes a frame late, and waits while a mouse button is down, as it is while a tab
 * is pressed: the chat would show its top until the button was let go. So does its keeping up as
 * the chat grows (a reply streaming in): for a frame, what's new shows below the view. This keeps
 * up in the frame the chat changes, before the library's observer (made after this one) looks, so
 * it finds nothing left to do. What the user opens or closes (a group of tool calls, Full
 * response) does so where it is: the chat doesn't scroll for it, and keeps to its bottom only if
 * it's still there. While it's `hidden` (none high, its lines laid out still), neither looks, so
 * nothing moves it: shown again, it's where it was, or, if it was at its bottom, at its bottom (as
 * it's grown since), in the frame it shows.
 */
export function useChatScroll(ready: boolean, hidden = false) {
  const stick = useStickToBottom({ initial: "instant", resize: "instant" });
  const { scrollRef, contentRef: stickTo, state, stopScroll, scrollToBottom } = stick;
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
  // A click on what opens and closes in the chat (not a menu's button); once it's there (first shown on its Tests tab, it's there later).
  useEffect(() => {
    const scroll = scrollRef.current;
    const toggle = (event: MouseEvent) => {
      if (!(event.target as Element).closest("[aria-expanded]:not([aria-haspopup])")) return;
      toggled.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (toggled.current = false)));
    };
    scroll?.addEventListener("click", toggle);
    return () => scroll?.removeEventListener("click", toggle);
  }, [scrollRef, hidden]);
  const content = useRef<HTMLElement | null>(null);
  const hiddenNow = useRef(hidden);
  /** The content followed (by this and by the library), unless it's hidden. */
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
  // Its own box, too, which the library doesn't follow: as it's made shorter or taller (the window, or the input box or the
  // plan under it), at its bottom, it stays there.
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
  return { ...stick, contentRef };
}

/** A mouse button is down: what the user selects then would change if the chat moved (as the library sees it). */
let mouseDown = false;
document.addEventListener("mousedown", () => (mouseDown = true));
document.addEventListener("mouseup", () => (mouseDown = false));
document.addEventListener("click", () => (mouseDown = false));
function selecting(scroll: HTMLElement): boolean {
  const selection = mouseDown ? getSelection() : null;
  const within = selection?.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null;
  return !!within && (within.contains(scroll) || scroll.contains(within));
}

type InstructionsLabel = "Instructions" | "System prompt";

/**
 * At the top of a chat, a spec or its tests: the instruction files its agent follows (AGENTS.md, CLAUDE.md), which open to
 * show them. In a spec and its tests, they're its system prompt, as they're all of it that's the user's (the app's own part
 * is in Settings › Skills).
 */
function InstructionsCard({ worktree, label, open, onOpenChange }: { worktree: string; label: InstructionsLabel; open: boolean; onOpenChange(open: boolean): void }) {
  const files = useQuery({ ...instructionsQuery(worktree), refetchOnWindowFocus: true }).data;
  if (!files?.length) return null;
  return (
    <Collapsible.Root className="instructions" open={open} onOpenChange={onOpenChange}>
      <Collapsible.Trigger className="instructions-head">
        {label === "System prompt" ? <ScrollText size={13} /> : <BookOpen size={13} />}
        <span className="instructions-label">{label}</span>
        {files.map((f) => (
          <span key={f.path} className="instructions-file">
            {f.path}
          </span>
        ))}
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Content className="instructions-body">
        {files.map((f) => (
          <section key={f.path}>
            <p className="instructions-path">{f.path}</p>
            <Markdown text={f.content} />
          </section>
        ))}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** At the top of a chat: the system prompt its next reply would have, the app's and the user's, in a line that opens to it. */
function SystemPromptCard({ threadId }: { threadId: string }) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  // Read each time it's opened (it changes with how chats show, the worktree's instructions and its tests), and opened once
  // it's read: at its whole height at once, not empty and then full. Only the last click counts.
  const clicks = useRef(0);
  const toggle = (opening: boolean) => {
    const click = ++clicks.current;
    if (!opening) return setOpen(false);
    const show = (text: string) => {
      if (click !== clicks.current) return;
      setPrompt(text);
      setOpen(true);
    };
    void api.systemPrompt(threadId).then(show, () => show(""));
  };
  return (
    <Collapsible.Root className="system-prompt-card" open={open} onOpenChange={toggle}>
      <Collapsible.Trigger className="system-prompt-head">
        <ScrollText size={13} />
        <span>System prompt</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Content className="system-prompt-body">
        <pre className="system-prompt">{prompt}</pre>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

const noAnswer = () => {};

/** Where the chat was compacted (see compaction.ts in the main process): a line that opens to the summary the agent went on from. */
function Compacted({ summary }: { summary: string }) {
  return (
    <Collapsible.Root className="compacted">
      <Collapsible.Trigger className="tool-call-head">
        <FoldVertical size={13} />
        <span className="tool-call-title">Compacted</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </Collapsible.Trigger>
      <Collapsible.Content className="compacted-summary">
        <Markdown text={summary} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** A checklist an agent keeps; one it got wrong shows as a failed tool call instead. */
const isTodo = (part: Part) => TODO_TOOLS.has(getToolName(part)) && part.state !== "output-error";

const withTodos = new WeakMap<UIMessage, boolean>();
/** Whether a message has a checklist (read once a message: a chat's messages stay the same objects as it grows). */
function hasTodo(m: UIMessage): boolean {
  let has = withTodos.get(m);
  if (has === undefined) withTodos.set(m, (has = m.role === "assistant" && m.parts.some((part) => isToolUIPart(part) && isTodo(part))));
  return has;
}

/** The chat's latest checklist while it's the latest exchange's (no message of the user's after it), to pin under the chat; else none. */
export function pinnedTodo(messages: UIMessage[]): Part | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "user") return null;
    if (!hasTodo(m) && !m.parts.some((part) => part.type === "steering-message")) continue;
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const part = m.parts[j];
      if (part.type === "steering-message") return null;
      if (isToolUIPart(part) && isTodo(part)) return part;
    }
  }
  return null;
}

/** The plan the agent keeps, stuck to the bottom of the chat, over its input box, open at first; the chat scrolls over it. */
export function PinnedPlan({ part, hidden }: { part: Part | null; hidden?: boolean }) {
  if (!part) return null;
  return (
    <div className="pinned-plan" hidden={hidden}>
      <TodoList part={part} pinned />
    </div>
  );
}

/** The user's messages, and each reply's text and tool calls. */
export function MessageList({
  messages,
  waiting,
  onAnswer = noAnswer,
  onReply,
  onRun,
  pinned = null,
}: {
  messages: UIMessage[];
  /** Tool calls waiting for the user, by id. */
  waiting?: ReadonlyMap<string, UserRequest>;
  onAnswer?(id: string, answer: RequestAnswer): void;
  /** Says something to the agent: a secret's card has a line to reply on, in place of Skip. */
  onReply?(text: string): Promise<void>;
  onRun?(command: string): void;
  /** The checklist pinned under the chat (its tool call's ID), which isn't drawn where it was written too. */
  pinned?: string | null;
}) {
  // Only messages with a checklist are told which is pinned: the others aren't drawn again when it changes.
  return messages.flatMap(steered).map((m) => <MessageItem key={m.id} message={m} waiting={waiting} onAnswer={onAnswer} onReply={onReply} onRun={onRun} pinned={hasTodo(m) ? pinned : null} />);
}

/** A reply as the turns it was: messages the user added while it ran (spec mode's) where it took them in, between its steps. */
function steered(m: UIMessage): UIMessage[] {
  if (m.role !== "assistant" || !m.parts.some((part) => part.type === "steering-message")) return [m];
  const out: UIMessage[] = [];
  let run: UIMessage["parts"] = [];
  for (const part of m.parts) {
    if (part.type !== "steering-message") {
      run.push(part);
      continue;
    }
    if (run.length > 0) out.push({ ...m, id: `${m.id}-${out.length}`, parts: run });
    run = [];
    out.push({ id: part.id, role: "user", parts: part.parts });
  }
  if (run.length > 0) out.push({ ...m, id: `${m.id}-${out.length}`, parts: run });
  return out;
}

/** Drawn again only when it changes, not each time a long chat grows. */
const MessageItem = memo(function MessageItem({
  message: m,
  waiting,
  onAnswer,
  onReply,
  onRun,
  pinned,
}: {
  message: UIMessage;
  waiting?: ReadonlyMap<string, UserRequest>;
  onAnswer(id: string, answer: RequestAnswer): void;
  onReply?(text: string): Promise<void>;
  onRun?(command: string): void;
  /** The checklist pinned under the chat, if it's this message's: not drawn here. */
  pinned: string | null;
}) {
  if (m.role === "user") {
    const files = m.parts.filter((part): part is FileUIPart => part.type === "file");
    // Files alone, with no words: numbered as every message is, but no bubble for the number alone.
    const text = /^\[(?:text )?\d+\]$/.test(messageText(m).trim()) ? "" : messageText(m);
    return (
      <>
        {files.length > 0 && (
          <div className="message-files">
            {files.map((file, i) => (
              <FileChip key={i} file={file} />
            ))}
          </div>
        )}
        {text && <div className="message">{text}</div>}
      </>
    );
  }
  // Text, checklists, and other tool calls in a row gathered into one group, and where the chat was compacted; other parts
  // (steps, reasoning) don't show.
  const shown: ({ key: string; text: string } | { key: string; calls: Part[] } | { key: string; todo: Part } | { key: string; summary: string } | { key: string; widget: string })[] = [];
  m.parts.forEach((part, i) => {
    const last = shown.at(-1);
    const told = isToolUIPart(part) ? toldText(part) : null;
    if (told) shown.push({ key: `told-${i}`, text: told });
    else if (part.type === "data-compaction") shown.push({ key: `compaction-${i}`, summary: String((part.data as { summary?: unknown } | undefined)?.summary ?? "") });
    else if (isToolUIPart(part) && getToolName(part) === "tell_user") return;
    else if (part.type === "text" && part.text) shown.push({ key: `text-${i}`, text: part.text });
    // A visual the agent drew, once it's all there (while it's written, its call's line).
    else if (isToolUIPart(part) && getToolName(part) === "show_widget" && part.state !== "input-streaming" && part.state !== "output-error" && typeof (part.input as { html?: unknown } | undefined)?.html === "string")
      shown.push({ key: part.toolCallId, widget: (part.input as { html: string }).html });
    else if (isToolUIPart(part) && isTodo(part)) {
      if (part.toolCallId !== pinned) shown.push({ key: part.toolCallId, todo: part });
    }
    else if (isToolUIPart(part)) {
      if (last && "calls" in last) last.calls.push(part);
      else shown.push({ key: part.toolCallId, calls: [part] });
    }
  });
  // Nothing to show yet (a reply just begun): no box, whose gap would move what's under it.
  if (shown.length === 0) return null;
  return (
    <div className="reply">
      {shown.map((item) =>
        "text" in item ? (
          <Markdown key={item.key} text={item.text} onRun={onRun} />
        ) : "todo" in item ? (
          <TodoList key={item.key} part={item.todo} />
        ) : "summary" in item ? (
          <Compacted key={item.key} summary={item.summary} />
        ) : "widget" in item ? (
          <Widget key={item.key} html={item.widget} />
        ) : (
          <ToolGroup key={item.key} calls={item.calls} waiting={waiting} onAnswer={onAnswer} onReply={onReply} />
        ),
      )}
    </div>
  );
});
