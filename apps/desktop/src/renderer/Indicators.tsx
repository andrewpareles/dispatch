import clsx from "clsx";
import type { ReactNode } from "react";
import type { WorktreeStatus } from "../shared/types";
import type { Activity } from "./activity";
import { Tip } from "./Tip";
import { VoidSpinner } from "./VoidSpinner";

/** Orange while it waits on the user, the Void cube turning while a reply's in progress, blue while one's unread; `tip` says more than `label`, if given. */
export function ActivityDot({ activity, label, tip }: { activity: Activity; label: string; tip?: ReactNode }) {
  return (
    <Tip label={tip ?? label}>
      {activity === "replying" ? (
        <span className="activity replying" role="img" aria-label={label}>
          <VoidSpinner />
        </span>
      ) : (
        <span className={clsx("activity", activity)} role="img" aria-label={label} />
      )}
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
