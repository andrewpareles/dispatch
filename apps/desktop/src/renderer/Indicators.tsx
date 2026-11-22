import clsx from "clsx";
import type { WorktreeStatus } from "../shared/types";
import type { Activity } from "./activity";
import { Tip } from "./Tip";

/** Orange while a reply is in progress, blue while one is unread. */
export function ActivityDot({ activity, label }: { activity: Activity; label: string }) {
  return (
    <Tip label={label}>
      <span className={clsx("activity", activity)} role="img" aria-label={label} />
    </Tip>
  );
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A worktree's uncommitted lines added and removed. Only shown, with no tooltip: clicking it is clicking its row. */
export function LineCounts({ status }: { status: WorktreeStatus | undefined }) {
  if (!status || (status.added === 0 && status.removed === 0)) return null;
  const { added, removed } = status;
  return (
    <span className="line-counts" role="img" aria-label={`Uncommitted changes: ${added} lines added, ${removed} removed`}>
      <span className="added">+{compact.format(added)}</span>
      <span className="removed">−{compact.format(removed)}</span>
    </span>
  );
}
