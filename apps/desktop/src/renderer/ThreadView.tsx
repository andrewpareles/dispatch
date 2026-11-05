import { useChat } from "@ai-sdk/react";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Thread } from "../shared/types";
import { errorMessage } from "./api";
import { chatFor, messageText } from "./chat";
import { Composer } from "./Composer";
import { Markdown } from "./Markdown";

interface ThreadViewProps {
  thread: Thread;
  /** Saves the user's message; the reply is asked for after. */
  onSend(text: string): Promise<void>;
}

export function ThreadView({ thread, onSend }: ThreadViewProps) {
  const { messages, status, error: replyError, sendMessage, stop } = useChat({ chat: chatFor(thread), throttle: 50 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const replying = status === "submitted" || status === "streaming";
  const last = messages[messages.length - 1];

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  return (
    <div className="thread">
      <div className="messages">
        <div className="messages-inner">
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
          {/* Keeps the view pinned to the bottom while a reply grows (see .scroll-anchor). */}
          <div ref={end} className="scroll-anchor" />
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
            void sendMessage({ text });
          }}
        />
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
