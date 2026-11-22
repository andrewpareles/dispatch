import { useChat } from "@ai-sdk/react";
import { useQuery } from "@tanstack/react-query";
import { getToolName, isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { BookOpen, ChevronRight, LoaderCircle } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import { api, errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { chatFor, messageText } from "./chat";
import { Composer, FileChip } from "./Composer";
import { FileLinks } from "./fileLinks";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { RequestCard, TODO_TOOLS, TodoList, ToolGroup, type Part } from "./ToolCall";

interface ThreadViewProps {
  thread: Thread;
  /** Tool calls in this chat waiting for the user. */
  requests: UserRequest[];
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend(text: string, files: FileUIPart[]): Promise<void>;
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

export function ThreadView({ thread, requests, onSend, onAnswer, onRun, onOpenFile, onModelChange, onOpenSettings, suggestion }: ThreadViewProps) {
  const { messages, status, error: replyError, sendMessage, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Files going with the next message, dropped anywhere on the chat.
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const { dropProps, dragging } = useFileDrop((added) => setFiles((current) => [...current, ...added]), setError);
  // Opens at the bottom and stays there as a reply grows, unless the user scrolls up.
  const { scrollRef, contentRef, scrollToBottom } = useChatScroll(true);
  const replying = status === "submitted" || status === "streaming";

  const waiting = useMemo(() => new Map(requests.map((r) => [r.id, r])), [requests]);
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
        <div className="messages-inner" ref={contentRef}>
          {thread.worktreePath && <InstructionsCard worktree={thread.worktreePath} />}
          <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
            <MessageList messages={messages} waiting={waiting} onAnswer={onAnswer} onRun={onRun} />
          </FileLinks>
          {requests
            .filter((r) => !shownCalls.has(r.id))
            .map((r) => (
              <RequestCard key={r.id} request={r} onAnswer={onAnswer} />
            ))}
          {thinking && <LoaderCircle size={16} className="spin reply-pending" />}
          {replyError && <p className="error">{replyError.message}</p>}
        </div>
      </div>
      <div className="thread-composer">
        <Composer
          placeholder="Reply"
          busy={busy}
          canSubmit={!replying}
          onStop={replying ? () => void stop() : undefined}
          files={files}
          onRemoveFile={(file) => setFiles((current) => current.filter((f) => f !== file))}
          dropping={dragging}
          suggestion={suggestion}
          onSubmit={async (text) => {
            setBusy(true);
            setError(null);
            try {
              await onSend(text, files);
            } catch (err) {
              setError(errorMessage(err));
              throw err;
            } finally {
              setBusy(false);
            }
            // Not files dropped while it was sending.
            setFiles((current) => current.filter((f) => !files.includes(f)));
            void scrollToBottom(); // a new message brings the view back down
            void sendMessage(text ? { text, files } : { files });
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
 * is pressed: the chat would show its top until the button was let go.
 */
export function useChatScroll(ready: boolean) {
  const stick = useStickToBottom({ initial: "instant", resize: "instant" });
  const opened = useRef(false);
  useLayoutEffect(() => {
    if (!ready || opened.current) return;
    opened.current = true;
    stick.state.scrollTop = stick.state.calculatedTargetScrollTop;
  }, [ready, stick.state]);
  return stick;
}

/** At the top of a chat: the instruction files its agent follows (AGENTS.md, CLAUDE.md), which open to show them. */
function InstructionsCard({ worktree }: { worktree: string }) {
  const files = useQuery({ queryKey: ["instructions", worktree], queryFn: () => api.instructions(worktree), staleTime: 30_000, refetchOnWindowFocus: true }).data;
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
  return messages.map((m) => <MessageItem key={m.id} message={m} waiting={waiting} onAnswer={onAnswer} onRun={onRun} latestTodo={latestTodo} />);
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
    if (part.type === "text" && part.text) shown.push({ key: `text-${i}`, text: part.text });
    else if (isToolUIPart(part) && isTodo(part)) shown.push({ key: part.toolCallId, todo: part });
    else if (isToolUIPart(part)) {
      if (last && "calls" in last) last.calls.push(part);
      else shown.push({ key: part.toolCallId, calls: [part] });
    }
  });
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
