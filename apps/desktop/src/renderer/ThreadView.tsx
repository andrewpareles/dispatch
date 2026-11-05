import { useChat } from "@ai-sdk/react";
import { isToolUIPart } from "ai";
import { LoaderCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { Approval, Thread } from "../shared/types";
import { errorMessage } from "./api";
import { chatFor, messageText } from "./chat";
import { Composer } from "./Composer";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";
import { ApprovalCard, ToolCall } from "./ToolCall";

interface ThreadViewProps {
  thread: Thread;
  /** Tool calls in this chat waiting for the user. */
  approvals: Approval[];
  /** Saves the user's message; the reply is asked for after. */
  onSend(text: string): Promise<void>;
  onAnswer(id: string, allowed: boolean): void;
  /** Runs a command from a reply in this chat's terminal. */
  onRun(command: string): void;
  /** This chat's replies come from `model` from now on. */
  onModelChange(model: string): void;
  onOpenSettings(): void;
}

export function ThreadView({ thread, approvals, onSend, onAnswer, onRun, onModelChange, onOpenSettings }: ThreadViewProps) {
  const { messages, status, error: replyError, sendMessage, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Opens at the bottom and stays there as a reply grows, unless the user scrolls up.
  const { scrollRef, contentRef, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });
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
    <div className="thread">
      <div className="messages" ref={scrollRef}>
        <div className="messages-inner" ref={contentRef}>
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="message">
                {messageText(m)}
              </div>
            ) : (
              <div key={m.id} className="reply">
                {m.parts.map((part, i) =>
                  part.type === "text" ? (
                    part.text && <Markdown key={i} text={part.text} onRun={onRun} />
                  ) : isToolUIPart(part) ? (
                    <ToolCall key={part.toolCallId} part={part} approval={waiting.get(part.toolCallId)} onAnswer={onAnswer} />
                  ) : null,
                )}
              </div>
            ),
          )}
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
          onSubmit={async (text) => {
            setBusy(true);
            setError(null);
            try {
              await onSend(text);
            } catch (err) {
              setError(errorMessage(err));
              throw err;
            } finally {
              setBusy(false);
            }
            void scrollToBottom(); // a new message brings the view back down
            void sendMessage({ text });
          }}
        >
          <ModelPicker value={thread.model} onChange={onModelChange} onOpenSettings={onOpenSettings} />
        </Composer>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
