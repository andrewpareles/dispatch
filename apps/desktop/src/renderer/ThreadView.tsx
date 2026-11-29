import { useChat } from "@ai-sdk/react";
import { useQuery } from "@tanstack/react-query";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { BookOpen, ChevronRight, LoaderCircle } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import type { MainTab } from "./ChatTabs";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { chatFor, messageText } from "./chat";
import { Composer, FileChip } from "./Composer";
import { FileLinks } from "./fileLinks";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { RightClickMenus } from "./RightClickMenu";
import { instructionsQuery, useAiSettings, useStableCallbacks } from "./queries";
import { SpecView } from "./SpecView";
import { FIND_TESTS, TestsView } from "./TestsView";
import { RequestCard, TODO_TOOLS, TodoList, toldText, ToolGroup, type Part } from "./ToolCall";

interface ThreadViewProps {
  thread: Thread;
  /** What shows over the input: the chat, or its worktree's tests. */
  tab: MainTab;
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
}

export function ThreadView({ thread, tab, requests, onSend, onSendSpec, onAnswer, onRun, onOpenFile, onModelChange, onOpenSettings, suggestion }: ThreadViewProps) {
  // Rather than the conversation: on the Tests tab, the worktree's test suites, with how each went when the agent last ran
  // them; in spec mode, what the user asked for, with how far the agent's got with each.
  const mode = useAiSettings()?.mode;
  const tests = tab === "tests";
  const spec = !tests && mode === "spec";
  const { messages, status, error: replyError, sendMessage, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Files going with the next message, dropped anywhere on the chat.
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const { dropProps, dragging } = useFileDrop((added) => setFiles((current) => [...current, ...added]), setError);
  // Opens at the bottom and stays there as a reply grows, unless the user scrolls up.
  const { scrollRef, contentRef, scrollToBottom } = useChatScroll(true);
  const replying = status === "submitted" || status === "streaming";

  // A question or a secret answered still asks until its call has the answer (which comes apart from the request's going): the card goes straight to the call's line.
  const [answered, setAnswered] = useState<ReadonlyMap<string, UserRequest>>(() => new Map());
  const waiting = useMemo(() => new Map([...answered, ...requests.map((r) => [r.id, r] as const)]), [requests, answered]);
  const { answer } = useStableCallbacks({
    answer: (id: string, value: RequestAnswer) => {
      const request = waiting.get(id);
      if (request && request.kind !== "approval") setAnswered((all) => new Map(all).set(id, request));
      onAnswer(id, value);
    },
  });
  const shownCalls = new Set(messages.flatMap((m) => m.parts.flatMap((p) => (isToolUIPart(p) ? [p.toolCallId] : []))));
  // A spinner while the model is thinking: not while text streams in, or a tool shows its own.
  const lastPart = messages.at(-1)?.role === "assistant" ? messages.at(-1)?.parts.at(-1) : undefined;
  const thinking =
    replying &&
    !(lastPart?.type === "text" && lastPart.text) &&
    !(lastPart && isToolUIPart(lastPart) && (lastPart.state === "input-streaming" || lastPart.state === "input-available"));

  return (
    <div className="thread" {...dropProps}>
      <div className="messages" ref={scrollRef}>
        {/* One right-click menu for the chat's file links and tool calls. */}
        <RightClickMenus>
          <div className="messages-inner" ref={contentRef}>
            {thread.worktreePath && <InstructionsCard worktree={thread.worktreePath} />}
            {tests ? (
              <TestsView
                worktree={thread.worktreePath}
                messages={messages}
                requests={requests}
                onAnswer={onAnswer}
                onFind={() => void onSend(FIND_TESTS, []).catch((err) => setError(errorMessage(err)))}
                busy={replying}
              />
            ) : spec ? (
              <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
                <SpecView thread={thread} messages={messages} replying={replying} requests={requests} onAnswer={onAnswer} onSend={(text) => onSendSpec(text, [])} />
              </FileLinks>
            ) : (
              <>
                <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
                  <MessageList messages={messages} waiting={waiting} onAnswer={answer} onRun={onRun} />
                </FileLinks>
                {requests
                  .filter((r) => !shownCalls.has(r.id))
                  .map((r) => (
                    <RequestCard key={r.id} request={r} onAnswer={onAnswer} />
                  ))}
                {thinking && <LoaderCircle size={16} className="spin reply-pending" />}
              </>
            )}
            {replyError && <p className="error">{replyError.message}</p>}
          </div>
        </RightClickMenus>
      </div>
      <div className="thread-composer">
        <Composer
          placeholder={spec ? "Add to the spec" : tests ? "Ask about the tests" : "Reply"}
          busy={busy}
          // A spec takes more while the agent works: each waits its turn.
          canSubmit={spec || !replying}
          onStop={!spec && replying ? () => void stop() : undefined}
          files={files}
          onRemoveFile={(file) => setFiles((current) => current.filter((f) => f !== file))}
          dropping={dragging}
          suggestion={suggestion}
          onSubmit={async (text) => {
            setBusy(true);
            setError(null);
            try {
              await (spec ? onSendSpec : onSend)(text, files);
            } catch (err) {
              setError(errorMessage(err));
              throw err;
            } finally {
              setBusy(false);
            }
            // Not files dropped while it was sending.
            setFiles((current) => current.filter((f) => !files.includes(f)));
            void scrollToBottom(); // a new message brings the view back down
            // A spec's message reaches the agent from the main process: in the reply going, or one of its own.
            if (!spec) void sendMessage(text ? { text, files } : { files });
          }}
          trailing={
            <>
              <ModelPicker value={thread.model} onChange={onModelChange} onOpenSettings={onOpenSettings} />
              <PermissionPicker />
            </>
          }
        />
        {error && <p className="error">{error}</p>}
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
 * it's still there.
 */
export function useChatScroll(ready: boolean) {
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
  // A click on what opens and closes in the chat (not a menu's button).
  useEffect(() => {
    const scroll = scrollRef.current;
    const toggle = (event: MouseEvent) => {
      if (!(event.target as Element).closest("[aria-expanded]:not([aria-haspopup])")) return;
      toggled.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (toggled.current = false)));
    };
    scroll?.addEventListener("click", toggle);
    return () => scroll?.removeEventListener("click", toggle);
  }, [scrollRef]);
  const contentRef = useCallback(
    (content: HTMLElement | null) => {
      follow.disconnect();
      if (content) follow.observe(content);
      stickTo(content);
    },
    [follow, stickTo],
  );
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!ready || opened.current || !scroll) return;
    opened.current = true;
    scrollQuietly(scroll, state.calculatedTargetScrollTop);
  }, [ready, scrollRef, state]);
  return { ...stick, contentRef };
}

/**
 * Scrolls without macOS's scrollbar showing, as it does for a script's scroll (and a chat keeping
 * at its bottom is one): it doesn't while the box can't scroll, so for that moment it can't. A
 * scrollbar that takes room shows anyway, and taking it away would lay the chat out again.
 */
function scrollQuietly(scroll: HTMLElement, top: number) {
  top = Math.max(0, top);
  if (scroll.scrollTop === top) return;
  const overlay = scroll.offsetWidth === scroll.clientWidth;
  if (overlay) scroll.style.overflowY = "hidden";
  scroll.scrollTop = top;
  if (overlay) scroll.style.overflowY = "";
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

/** At the top of a chat: the instruction files its agent follows (AGENTS.md, CLAUDE.md), which open to show them. */
function InstructionsCard({ worktree }: { worktree: string }) {
  const files = useQuery({ ...instructionsQuery(worktree), refetchOnWindowFocus: true }).data;
  if (!files?.length) return null;
  return (
    <Collapsible.Root className="instructions">
      <Collapsible.Trigger className="instructions-head">
        <BookOpen size={13} />
        <span className="instructions-label">Instructions</span>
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

const noAnswer = () => {};

/** A checklist an agent keeps; one it got wrong shows as a failed tool call instead. */
const isTodo = (part: Part) => TODO_TOOLS.has(getToolName(part)) && part.state !== "output-error";

/** The user's messages, and each reply's text and tool calls. */
export function MessageList({
  messages,
  waiting,
  onAnswer = noAnswer,
  onRun,
}: {
  messages: UIMessage[];
  /** Tool calls waiting for the user, by id. */
  waiting?: ReadonlyMap<string, UserRequest>;
  onAnswer?(id: string, answer: RequestAnswer): void;
  onRun?(command: string): void;
}) {
  // The chat's latest checklist shows open; earlier ones are a line each.
  const latestTodo = useMemo(() => {
    for (const m of [...messages].reverse()) {
      for (const part of [...m.parts].reverse()) if (isToolUIPart(part) && isTodo(part)) return part.toolCallId;
    }
    return null;
  }, [messages]);
  return messages.flatMap(steered).map((m) => <MessageItem key={m.id} message={m} waiting={waiting} onAnswer={onAnswer} onRun={onRun} latestTodo={latestTodo} />);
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
  onRun,
  latestTodo,
}: {
  message: UIMessage;
  waiting?: ReadonlyMap<string, UserRequest>;
  onAnswer(id: string, answer: RequestAnswer): void;
  onRun?(command: string): void;
  /** The chat's latest checklist's tool call. */
  latestTodo: string | null;
}) {
  if (m.role === "user") {
    const files = m.parts.filter((part): part is FileUIPart => part.type === "file");
    const text = messageText(m);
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
  // Text, checklists, and other tool calls in a row gathered into one group; other parts (steps, reasoning) don't show.
  const shown: ({ key: string; text: string } | { key: string; calls: Part[] } | { key: string; todo: Part })[] = [];
  m.parts.forEach((part, i) => {
    const last = shown.at(-1);
    const told = isToolUIPart(part) ? toldText(part) : null;
    if (told) shown.push({ key: `told-${i}`, text: told });
    else if (isToolUIPart(part) && getToolName(part) === "tell_user") return;
    else if (part.type === "text" && part.text) shown.push({ key: `text-${i}`, text: part.text });
    else if (isToolUIPart(part) && isTodo(part)) shown.push({ key: part.toolCallId, todo: part });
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
          <TodoList key={item.key} part={item.todo} latest={item.key === latestTodo} />
        ) : (
          <ToolGroup key={item.key} calls={item.calls} waiting={waiting} onAnswer={onAnswer} />
        ),
      )}
    </div>
  );
});
