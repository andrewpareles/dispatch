import clsx from "clsx";
import { useState } from "react";

declare module "react" {
  interface CSSProperties {
    "--letters"?: number;
  }
}

/**
 * A task's name where it shows (its row, its page's title): changed while it's shown, the same task's (named by the model a
 * moment after it's made), it types itself in (.name-in); shown first, or another task's, it's just there.
 */
export function NameIn({ id, text, className }: { id: string; text: string; className: string }) {
  const [last, setLast] = useState({ id, text });
  const [typing, setTyping] = useState<string | null>(null);
  if (last.id !== id || last.text !== text) {
    setLast({ id, text });
    setTyping(last.id === id ? text : null);
  }
  return (
    <span key={text} className={clsx(className, typing === text && "name-in")} style={{ "--letters": text.length }} onAnimationEnd={() => setTyping(null)}>
      {text}
    </span>
  );
}
