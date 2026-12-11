import { useEffect, useRef } from "react";

interface NameInputProps {
  value: string;
  className: string;
  label: string;
  placeholder?: string;
  /** The new name; null when cancelled, emptied or unchanged. */
  onDone: (next: string | null) => void;
}

/** A name being typed in place: Enter or clicking away saves, Escape cancels. */
export function NameInput({ value, className, label, placeholder, onDone }: NameInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const finish = (raw: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = raw?.replace(/\s+/g, " ").trim();
    onDone(next && next !== value ? next : null);
  };
  // Focus a frame later rather than on mount: when this comes from a menu, the closing menu
  // still traps focus, would pull it back, and that blur would end it at once.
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
