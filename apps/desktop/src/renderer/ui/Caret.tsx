import clsx from "clsx";
import { Triangle } from "lucide-react";

/** A project's caret in the sidebar (docs/design.md, Caret): a small triangle after its name, pointing right while it's closed and down while it's open. */
export function Caret({ open }: { open?: boolean }) {
  return <Triangle size={8} fill="currentColor" className={clsx("caret", open && "open")} aria-hidden />;
}
