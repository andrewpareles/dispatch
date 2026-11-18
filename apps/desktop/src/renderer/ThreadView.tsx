import { useChat } from "@ai-sdk/react";
import { isToolUIPart, type FileUIPart, type UIMessage } from "ai";
import { LoaderCircle } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { Approval, Thread } from "../shared/types";
import { errorMessage } from "./api";
import { useFileDrop } from "./attachments";
import { chatFor, messageText } from "./chat";
import { Composer, FileChip } from "./Composer";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { ApprovalCard, ToolGroup, type Part } from "./ToolCall";

interface ThreadViewProps {
  thread: Thread;
  /** Tool calls in this chat waiting for the user. */
  approvals: Approval[];
  /** Saves the user's message and its files; the reply is asked for after. */
  onSend(text: string, files: FileUIPart[]): Promise<void>;
  onAnswer(id: string, allowed: boolean): void;
  /** Runs a command from a reply in this chat's terminal; none without a folder. */
  onRun?(command: string): void;
  /** This chat's replies come from `model` from now on. */
  onModelChange(model: string): void;
  onOpenSettings(): void;
}

export function ThreadView({ thread, approvals, onSend, onAnswer, onRun, onModelChange, onOpenSettings }: ThreadViewProps) {
  const { messages, status, error: replyError, sendMessage, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Files going with the next message, dropped anywhere on the chat.
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const { dropProps, dragging } = useFileDrop((added) => setFiles((current) => [...current, ...added]), setError);
  // Opens at the bottom and stays there as a reply grows, unless the user scrolls up.
  const { scrollRef, contentRef, scrollToBottom } = useChatScroll(true);
  const replying = status === "submitted" || status === "streaming";

  const waiting = useMemo(() => new Map(approvals.map((a) => [a.id, a])), [approvals]);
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
          <MessageList messages={messages} waiting={waiting} onAnswer={onAnswer} onRun={onRun} />
          {approvals
            .filter((a) => !shownCalls.has(a.id))
            .map((a) => (
              <ApprovalCard key={a.id} approval={a} onAnswer={onAnswer} />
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

const noAnswer = () => {};

/** The user's messages, and each reply's text and tool calls. */
export function MessageList({
  messages,
  waiting,
  onAnswer = noAnswer,
  onRun,
}: {
  messages: UIMessage[];
  /** Tool calls waiting for the user, by id. */
  waiting?: ReadonlyMap<string, Approval>;
  onAnswer?(id: string, allowed: boolean): void;
  onRun?(command: string): void;
}) {
  return messages.map((m) => <MessageItem key={m.id} message={m} waiting={waiting} onAnswer={onAnswer} onRun={onRun} />);
}

/** Drawn again only when it changes, not each time a long chat grows. */
const MessageItem = memo(function MessageItem({
  message: m,
  waiting,
  onAnswer,
  onRun,
}: {
  message: UIMessage;
  waiting?: ReadonlyMap<string, Approval>;
  onAnswer(id: string, allowed: boolean): void;
  onRun?(command: string): void;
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
  // Text, and tool calls in a row gathered into one group; other parts (steps, reasoning) don't show.
  const shown: ({ key: string; text: string } | { key: string; calls: Part[] })[] = [];
  m.parts.forEach((part, i) => {
    const last = shown.at(-1);
    if (part.type === "text" && part.text) shown.push({ key: `text-${i}`, text: part.text });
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
        ) : (
          <ToolGroup key={item.key} calls={item.calls} waiting={waiting} onAnswer={onAnswer} />
        ),
      )}
    </div>
  );
});
