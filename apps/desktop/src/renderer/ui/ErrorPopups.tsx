import { CircleAlert, RotateCw, X } from "lucide-react";
import { Toast } from "radix-ui";
import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { errorMessage } from "../api";

/**
 * What went wrong, as a small popup at the window's top right (docs/design.md, Error popup): what failed, why under it,
 * and Retry where trying again can help. Every error the app shows is one, never a box in the page nor a dialog. It stays
 * till it's closed, or what failed is gone; the same one again doesn't stack, and more than three, the oldest go.
 */
interface Popup {
  id: string;
  title: string;
  message: string;
  retry?: () => void;
  /** Closed by the user: × or swiped away. */
  onClose?: () => void;
  open: boolean;
}

const MOST = 3;
let popups: readonly Popup[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, number>();

const set = (next: readonly Popup[]) => {
  popups = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Gone from the list once it's slid out. */
const later = (id: string) => {
  window.clearTimeout(timers.get(id));
  timers.set(
    id,
    window.setTimeout(() => {
      timers.delete(id);
      set(popups.filter((p) => p.id !== id || p.open));
    }, 300),
  );
};

function put(popup: Omit<Popup, "open">) {
  window.clearTimeout(timers.get(popup.id));
  timers.delete(popup.id);
  if (popups.some((p) => p.id === popup.id)) {
    set(popups.map((p) => (p.id === popup.id ? { ...popup, open: true } : p)));
    return;
  }
  const open = popups.filter((p) => p.open);
  const over = new Set(open.slice(0, Math.max(0, open.length - (MOST - 1))).map((p) => p.id));
  set([...popups.map((p) => (over.has(p.id) ? { ...p, open: false } : p)), { ...popup, open: true }]);
  for (const id of over) later(id);
}

function dismiss(id: string) {
  if (!popups.some((p) => p.id === id && p.open)) return;
  set(popups.map((p) => (p.id === id ? { ...p, open: false } : p)));
  later(id);
}

/** Something just done failed: what (`title`, "Couldn’t …"), and why. */
export function showError(title: string, error: unknown) {
  const message = errorMessage(error);
  put({ id: `${title}\n${message}`, title, message });
}

/**
 * An error that stands (a load that failed, a send that didn't go): its popup while it does and what failed is shown,
 * with Retry if `retry`. Closed, it stays closed till it fails again (a new error: Retry, another try), so what's polled
 * stops polling while it fails. `shared`, an id for an error more than one place shows, so it's one popup.
 */
export function useErrorPopup(error: unknown, title: string, retry?: () => void, shared?: string) {
  const own = useId();
  const id = shared ?? own;
  const message = error === null || error === undefined || error === "" ? null : errorMessage(error);
  const closed = useRef<unknown>(undefined);
  const retrying = useRef(retry);
  retrying.current = retry;
  const canRetry = !!retry;
  useEffect(() => {
    if (message === null) {
      closed.current = undefined;
      return;
    }
    if (closed.current === error) return;
    put({ id, title, message, retry: canRetry ? () => retrying.current?.() : undefined, onClose: () => (closed.current = error) });
  }, [error, message, title, canRetry, id]);
  useEffect(() => (message === null ? undefined : () => dismiss(id)), [message, id]);
}

/** Where they show, once, at the app's root. */
export function ErrorPopups() {
  const shown = useSyncExternalStore(subscribe, () => popups);
  return (
    <Toast.Provider swipeDirection="right" label="Error">
      {shown.map((popup) => (
        <Toast.Root
          key={popup.id}
          className="error-popup"
          open={popup.open}
          duration={Infinity}
          // Clickable over a dialog opened after it, which would turn it off with the rest of the window.
          style={{ pointerEvents: "auto" }}
          onOpenChange={(open) => {
            if (open) return;
            popup.onClose?.();
            dismiss(popup.id);
          }}
        >
          <CircleAlert size={14} className="error-popup-icon" />
          <div className="error-popup-text">
            <Toast.Title className="error-popup-title">{popup.title}</Toast.Title>
            {popup.message && <Toast.Description className="error-popup-message">{popup.message}</Toast.Description>}
            {popup.retry && (
              <button
                type="button"
                className="button small error-popup-retry"
                onClick={() => {
                  dismiss(popup.id);
                  popup.retry?.();
                }}
              >
                <RotateCw size={13} />
                Retry
              </button>
            )}
          </div>
          <Toast.Close className="icon-button small error-popup-close" aria-label="Close">
            <X size={14} />
          </Toast.Close>
        </Toast.Root>
      ))}
      <Toast.Viewport className="error-popups" />
    </Toast.Provider>
  );
}
