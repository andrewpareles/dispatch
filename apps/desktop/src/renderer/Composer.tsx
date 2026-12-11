import type { FileUIPart } from "ai";
import clsx from "clsx";
import { CircleArrowUp, FileText, LoaderCircle, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { platform } from "./api";
import { useOpenAttachment } from "./attachmentFiles";
import { useErrorPopup } from "./ui/ErrorPopups";

interface ComposerProps {
  placeholder: string;
  /** Resolves when sent; rejects to keep the text (the caller shows the error). */
  onSubmit: (text: string) => Promise<void>;
  busy?: boolean;
  canSubmit?: boolean;
  initialText?: string;
  /** Sends `initialText` as soon as the composer mounts. */
  autoSubmit?: boolean;
  /** Shows a stop button instead of the send button. */
  onStop?: () => void;
  /** Controls under the bar at the left, e.g. project and worktree pickers. */
  children?: ReactNode;
  /** Controls under the bar at the right, e.g. the model picker. */
  trailing?: ReactNode;
  /** Files going with the message, over its text; with one, the text can be empty. */
  files?: FileUIPart[];
  onRemoveFile?: (file: FileUIPart) => void;
  /** Files are being dragged over the chat, to go here. */
  dropping?: boolean;
  /** Floats over the box, centered: a next step to suggest, such as the task's Create PR. */
  suggestion?: ReactNode;
  /** Why what was sent (or dropped in) didn't go: in the box, over what's typed, until something's typed. */
  error?: string | null;
  onClearError?: () => void;
  /** What's typed, when the caller keeps it (a new chat's page keeps it for each place), with what changes it; else the box keeps it, from `initialText`. */
  text?: string;
  onTextChange?: (text: string) => void;
  /** ⌘Enter (Ctrl+Enter off a Mac), where it sends another way: the Kanban's adds the task to Unassigned. */
  onSubmitAlt?: (text: string) => Promise<void>;
  /** In the box, left of Send: the eye. */
  beside?: ReactNode;
  /** Atop the box, a line of its own: a new task's title, the box opened out. */
  head?: ReactNode;
  /** Along the box's bottom, left of Send: a new task's priority, and who's making it. */
  props?: ReactNode;
  /** Opened out, folding back: its head and props shrinking away, still there till they've gone. */
  closing?: boolean;
}

const noFiles: FileUIPart[] = [];

export function Composer({
  placeholder,
  onSubmit,
  busy = false,
  canSubmit = true,
  initialText = "",
  autoSubmit = false,
  onStop,
  children,
  trailing,
  files = noFiles,
  onRemoveFile,
  dropping = false,
  suggestion,
  error = null,
  onClearError,
  text: kept,
  onTextChange,
  onSubmitAlt,
  beside,
  head,
  props,
  closing = false,
}: ComposerProps) {
  useErrorPopup(error, "That didn’t work");
  const [own, setOwn] = useState(initialText);
  const text = kept ?? own;
  const setText = onTextChange ?? setOwn;
  const input = useRef<HTMLTextAreaElement>(null);
  const ready = canSubmit && !busy && (text.trim().length > 0 || files.length > 0);

  async function submit(send = onSubmit) {
    if (!ready) return;
    try {
      await send(text.trim());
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
      {suggestion && <div className="composer-suggestion">{suggestion}</div>}
      {/* Clicking around the text still puts the cursor in it. */}
      <div
        className={clsx("composer-box", dropping && "dropping", head && "opened", closing && "closing")}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          input.current?.focus();
        }}
      >
        {head && <div className="composer-head">{head}</div>}
        {files.length > 0 && (
          <div className="composer-files">
            {files.map((file, i) => (
              <FileChip key={i} file={file} onRemove={onRemoveFile && (() => onRemoveFile(file))} />
            ))}
          </div>
        )}
        <textarea
          ref={input}
          rows={1}
          value={text}
          placeholder={placeholder}
          autoFocus
          readOnly={busy}
          onChange={(e) => {
            setText(e.target.value);
            if (error) onClearError?.();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && onStop) {
              e.preventDefault();
              onStop();
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              const alt = onSubmitAlt && (platform === "darwin" ? e.metaKey : e.ctrlKey);
              void submit(alt ? onSubmitAlt : onSubmit);
            }
          }}
        />
        {props && <div className="composer-props">{props}</div>}
        {beside}
        {/* While a reply's going, Stop; Send instead once something's typed where more can go meanwhile (a spec), and as it
            goes: neither the click that sent it nor a double-click's second stops the reply. */}
        {onStop && !ready && !busy ? (
          <button type="button" className="send" aria-label="Stop" onClick={(e) => e.detail <= 1 && onStop()}>
            <Square size={12} fill="currentColor" strokeWidth={0} />
          </button>
        ) : (
          <button type="submit" className="send" disabled={!ready} aria-label="Send">
            {busy ? <LoaderCircle size={16} className="spin" /> : <CircleArrowUp size={22} />}
          </button>
        )}
      </div>
      {(children || trailing) && (
        <div className="composer-footer">
          <div className="composer-options">{children}</div>
          {trailing}
        </div>
      )}
    </form>
  );
}

/** A file sent with a message, by name (an image with a small preview over it); in the composer, with an × to take it off. */
export function FileChip({ file, onRemove }: { file: FileUIPart; onRemove?: () => void }) {
  // Clicked, it opens in the Files tab beside the chat.
  const open = useOpenAttachment();
  const name = (
    <>
      <FileText size={14} />
      <span className="file-chip-name">{file.filename ?? "File"}</span>
    </>
  );
  const chip = (
    <span className="file-chip">
      {open ? (
        <button type="button" className="file-chip-open" onClick={() => open(file)}>
          {name}
        </button>
      ) : (
        name
      )}
      {onRemove && (
        <button type="button" className="file-chip-remove" aria-label="Remove" onClick={onRemove}>
          <X size={12} />
        </button>
      )}
    </span>
  );
  if (!file.mediaType.startsWith("image/")) return chip;
  return (
    <span className="file-attachment">
      <img className="file-preview" src={file.url} alt="" draggable={false} onClick={open ? () => open(file) : undefined} />
      {chip}
    </span>
  );
}
