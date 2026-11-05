import { ArrowUp, LoaderCircle, Square } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface ComposerProps {
  placeholder: string;
  /** Resolves when sent; rejects to keep the text (the caller shows the error). */
  onSubmit(text: string): Promise<void>;
  busy?: boolean;
  canSubmit?: boolean;
  initialText?: string;
  /** Sends `initialText` as soon as the composer mounts. */
  autoSubmit?: boolean;
  /** Shows a stop button instead of the send button. */
  onStop?: () => void;
  /** Controls shown next to the send button, e.g. project and worktree pickers. */
  children?: ReactNode;
}

export function Composer({
  placeholder,
  onSubmit,
  busy = false,
  canSubmit = true,
  initialText = "",
  autoSubmit = false,
  onStop,
  children,
}: ComposerProps) {
  const [text, setText] = useState(initialText);
  const input = useRef<HTMLTextAreaElement>(null);
  const ready = canSubmit && !busy && text.trim().length > 0;

  // Grow with the text, up to the max height set in CSS.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  async function submit() {
    if (!ready) return;
    try {
      await onSubmit(text.trim());
      setText("");
    } catch {
      // keep the text so nothing is lost
    }
  }

  // On mount only. The ref stops StrictMode's second effect run from sending it again.
  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (autoSubmit && !autoSubmitted.current) {
      autoSubmitted.current = true;
      void submit();
    }
  }, []);

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={input}
        rows={1}
        value={text}
        placeholder={placeholder}
        autoFocus
        readOnly={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      <div className="composer-bar">
        <div className="composer-options">{children}</div>
        {onStop ? (
          <button type="button" className="send" aria-label="Stop" onClick={onStop}>
            <Square size={11} fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className="send" disabled={!ready} aria-label="Send">
            {busy ? <LoaderCircle size={16} className="spin" /> : <ArrowUp size={16} />}
          </button>
        )}
      </div>
    </form>
  );
}
