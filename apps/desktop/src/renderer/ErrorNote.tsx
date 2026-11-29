import clsx from "clsx";
import { CircleAlert, RotateCw } from "lucide-react";
import type { ReactNode } from "react";

/**
 * What went wrong, where it did: a note of its own, an ⚠ and the words in a faint box of the danger
 * color, not loose red text; and Retry at its right, where trying again can help.
 */
export function ErrorNote({ children, onRetry, className }: { children: ReactNode; onRetry?(): void; className?: string }) {
  return (
    <div className={clsx("error-note", className)} role="alert">
      <CircleAlert size={14} className="error-note-icon" />
      <p className="error">{children}</p>
      {onRetry && (
        <button type="button" className="button" onClick={onRetry}>
          <RotateCw size={13} />
          Retry
        </button>
      )}
    </div>
  );
}
