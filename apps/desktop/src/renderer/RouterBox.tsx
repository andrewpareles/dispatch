import { ArrowUp } from "lucide-react";
import { useCallback, useRef, useState, type ReactElement } from "react";
import { call, errorText, useAppSettings } from "./api";
import { ModelSelect } from "./ModelSelect";
import { MEDIUM, useKeys } from "./ui";
import { useTypeInto } from "./useTypeInto";

/** The model new tasks start on, their manager's and so their agents': the app's, the one Settings has too. */
function NewTasksModel(): ReactElement {
  const [version, setVersion] = useState(0);
  const model = useAppSettings(version)?.model ?? null;
  const pick = (picked: string) => {
    call("saveAppSettings", { model: picked }).then(
      () => setVersion((v) => v + 1),
      (error: unknown) => console.error("The model for new tasks wasn't saved.", { error }),
    );
  };
  return <ModelSelect value={model} pick={pick} label="Model for new tasks" />;
}

/** Sends what's typed to the router: what's being sent, and what went wrong with the last of it. */
function useRouter(projectId: string, onRouting: (texts: string[]) => void): { error: string | null; route: (typed: string, start: boolean) => Promise<boolean> } {
  const [error, setError] = useState<string | null>(null);
  const sending = useRef<string[]>([]);
  const route = async (typed: string, start: boolean) => {
    setError(null);
    sending.current = [...sending.current, typed];
    onRouting(sending.current);
    const outcome = await call("route", projectId, { text: typed, start }).then(
      (routed) => ({ error: routed.error && `“${routed.title}” is in the backlog: ${routed.error}`, sent: true }),
      (cause: unknown) => ({ error: errorText(cause), sent: false }),
    );
    sending.current = sending.current.filter((t) => t !== typed);
    onRouting(sending.current);
    setError(outcome.error);
    return outcome.sent;
  };
  return { error, route };
}

/** The box at the bottom: what's typed becomes a task, its spec what's typed, started (Enter) or only added (⌘Enter); or, about a task, more of its spec. */
export function RouterBox({ projectId, onRouting }: { projectId: string; onRouting: (texts: string[]) => void }): ReactElement {
  const [text, setText] = useState("");
  // Typing goes to it, and ⌘L, unless a task or a dialog is open.
  const box = useTypeInto(".task-backdrop");
  const { error, route } = useRouter(projectId, onRouting);
  useKeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "l" || document.querySelector(".task-backdrop, .modal")) return;
        e.preventDefault();
        box.current?.focus();
      },
      [box],
    ),
  );
  const send = (start: boolean) => {
    const typed = text.trim();
    if (!typed) return;
    setText("");
    void route(typed, start).then((sent) => sent || setText((now) => now || typed));
  };
  return (
    <div className="router">
      {error && <p className="router-error error" role="alert">{error}</p>}
      {/* A click on the box goes to its text, unless it's on one of its controls (the model's menu, which would close at once). */}
      <div className="router-box" onClick={(e) => !(e.target as Element).closest("select, button") && box.current?.focus()}>
        <textarea
          ref={box}
          rows={1}
          value={text}
          aria-label="New task"
          placeholder="Describe a task, or add to one by naming it"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send(!(e.metaKey || e.ctrlKey));
          }}
        />
        <NewTasksModel />
        <button type="button" className="send" aria-label="Add and start" disabled={!text.trim()} onClick={() => send(true)}>
          <ArrowUp size={MEDIUM} />
        </button>
      </div>
      <Hints />
    </div>
  );
}

/** What Enter and ⌘Enter do, written as macOS writes shortcuts in its menus: plain symbols, ⌘ for Command, ↩ for Return. */
function Hints(): ReactElement {
  return <div className="router-hints faint">↩ add and start · ⌘↩ add to backlog</div>;
}
