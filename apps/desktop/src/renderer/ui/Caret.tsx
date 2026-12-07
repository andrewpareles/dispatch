import clsx from "clsx";
import { ChevronRight } from "lucide-react";

/** A project's caret in the sidebar (docs/design.md, Caret): the chevron what opens in a chat has, after its name, pointing right while it's closed and down while it's open. */
export function Caret({ open }: { open?: boolean }) {
  return <ChevronRight size={12} className={clsx("caret", open && "open")} aria-hidden />;
}
