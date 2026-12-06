import clsx from "clsx";
import { Triangle } from "lucide-react";

/**
 * What a click opens or closes (docs/design.md, Caret): a small triangle after its words, as a project's in the sidebar,
 * pointing right while it's closed and down while it's open. In a Radix trigger, its open state turns it; else `open` does.
 */
export function Caret({ open }: { open?: boolean }) {
  return <Triangle size={8} fill="currentColor" className={clsx("caret", open && "open")} aria-hidden />;
}
