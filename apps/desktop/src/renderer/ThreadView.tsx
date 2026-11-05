import { useChat } from "@ai-sdk/react";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { Thread } from "../shared/types";
import { errorMessage } from "./api";
import { chatFor, messageText } from "./chat";
import { Composer } from "./Composer";
import { Markdown } from "./Markdown";
import { ModelPicker } from "./ModelPicker";

interface ThreadViewProps {
  thread: Thread;
  /** Saves the user's message; the reply is asked for after. */
  onSend(text: string): Promise<void>;
  /** This chat's replies come from `model` from now on. */
  onModelChange(model: string): void;
  onOpenSettings(): void;
}

export function ThreadView({ thread, onSend, onModelChange, onOpenSettings }: ThreadViewProps) {
  const { messages, status, error: replyError, sendMessage, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Opens at the bottom and stays there as a reply grows, unless the user scrolls up.
  const { scrollRef, contentRef, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });
  const replying = status === "submitted" || status === "streaming";
  const last = messages[messages.length - 1];

  return (
    <div className="thread">
      <div className="messages" ref={scrollRef}>
        <div className="messages-inner" ref={contentRef}>
          {messages.map((m) => {
            const text = messageText(m);
            if (m.role === "user") {
              return (
                <div key={m.id} className="message">
                  {text}
                </div>
              );
            }
            return text ? <Markdown key={m.id} text={text} /> : null;
          })}
          {replying && !(last?.role === "assistant" && messageText(last)) && (
            <LoaderCircle size={16} className="spin reply-pending" />
          )}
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
