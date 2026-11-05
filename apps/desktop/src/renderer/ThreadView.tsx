import { useEffect, useRef, useState } from "react";
import type { Thread } from "../shared/types";
import { errorMessage } from "./api";
import { Composer } from "./Composer";

interface ThreadViewProps {
  thread: Thread;
  onSend(text: string): Promise<void>;
}

export function ThreadView({ thread, onSend }: ThreadViewProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [thread.messages.length]);

  return (
    <div className="thread">
      <div className="messages">
        <div className="messages-inner">
          {thread.messages.map((m) => (
            <div key={m.id} className="message">
              {m.text}
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>
      <div className="thread-composer">
        <Composer
          placeholder="Reply"
          busy={busy}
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
          }}
        />
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
