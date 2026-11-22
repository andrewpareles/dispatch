import { useSyncExternalStore } from "react";

/** The time, a minute at a time, shared by everything showing how long ago something was. */
let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    now = Date.now();
    for (const l of listeners) l();
  }, 60_000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Now, to the minute: whoever shows "3m ago" draws again as it becomes "4m ago". */
export const useMinute = (): number => useSyncExternalStore(subscribe, () => now);
