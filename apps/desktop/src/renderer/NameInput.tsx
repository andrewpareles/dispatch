import { useEffect, useRef } from "react";

/** A name typed in place: Enter or clicking away saves, Escape cancels. `onDone`: null when cancelled, emptied or unchanged. */
export function NameInput({ value, className, label, placeholder, onDone }: { value: string; className: string; label: string; placeholder?: string; onDone: (next: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const finish = (raw: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = raw?.replace(/\s+/g, " ").trim();
    onDone(next && next !== value ? next : null);
  };
  // A frame later: from a menu, the closing menu still traps the focus, would pull it back, and that blur would end it at once.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <input
      ref={input}
      className={className}
      aria-label={label}
      placeholder={placeholder}
      defaultValue={value}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
