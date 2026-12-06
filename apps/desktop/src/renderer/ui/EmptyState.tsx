import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Nothing to show in a pane (docs/design.md, Empty): a line in its middle, and under it the one button that would fill it,
 * if there is one; an icon over it only where nothing else in the pane says what it is.
 */
export function EmptyState({ children, action, icon: Icon }: { children: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="empty-state">
      {Icon && <Icon size={24} strokeWidth={1.75} />}
      <p>{children}</p>
      {action}
    </div>
  );
}
