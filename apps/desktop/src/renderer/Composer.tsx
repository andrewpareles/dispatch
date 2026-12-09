import { ArrowUp, Square } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";
import { errorText } from "./api";
import { ModelSelect } from "./ModelSelect";
import { MEDIUM, TINY, useTheirs } from "./ui";
import { useTypeInto } from "./useTypeInto";

interface ComposerProps {
  placeholder: string;
  onSend: (text: string) => Promise<void>;
  onStop: (() => void) | null;
  model: { value: string | null; pick: (model: string) => void } | null;
}

/** The box to write to a chat; on another person's task, whose it is instead, since only they write to it. */
export function Composer(props: ComposerProps): ReactElement {
  const theirs = useTheirs();
  return theirs ? <p className="composer theirs faint">{`${theirs}'s task`}</p> : <Box {...props} />;
}

function Box({ placeholder, onSend, onStop, model }: ComposerProps): ReactElement {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Typing anywhere comes to it; and it's ready to type in as soon as it's shown (a task opened, a tab picked, a new agent's).
  const box = useTypeInto(null);
  useEffect(() => {
    box.current?.focus();
  }, [box]);
  const send = () => {
    const typed = text.trim();
    if (!typed) return;
    setText("");
    setError(null);
    onSend(typed).catch((cause: unknown) => {
      setError(errorText(cause));
      setText(typed);
    });
  };
  return (
    <div className="composer">
      {error && <p className="error">{error}</p>}
      {/* A click on the box goes to its text, unless it's on one of its controls (the model's menu, which would close at once). */}
      <div className="composer-box" onClick={(e) => !(e.target as Element).closest("select, button") && box.current?.focus()}>
        <textarea
          ref={box}
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        {model && <ModelSelect value={model.value} pick={model.pick} label="Model" />}
        {onStop && !text.trim() ? (
          <button type="button" className="send" aria-label="Stop" onClick={onStop}>
            <Square size={TINY} />
          </button>
        ) : (
          <button type="button" className="send" aria-label="Send" disabled={!text.trim()} onClick={send}>
            <ArrowUp size={MEDIUM} />
          </button>
        )}
      </div>
    </div>
  );
}
