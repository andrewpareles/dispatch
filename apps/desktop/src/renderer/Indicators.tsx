import clsx from "clsx";
import { Clock, SquareCheck } from "lucide-react";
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

/** A worktree's uncommitted lines added and removed; clicking shows the changes. */
export function LineCounts({ status, onClick }: { status: WorktreeStatus | undefined; onClick(): void }) {
  if (!status || (status.added === 0 && status.removed === 0)) return null;
  const { added, removed } = status;
  return (
    <Tip label="Uncommitted changes">
      <button
        type="button"
        className="line-counts"
        aria-label={`Uncommitted changes: ${added} lines added, ${removed} removed`}
        onClick={onClick}
      >
        <span className="added">+{compact.format(added)}</span>
        <span className="removed">−{compact.format(removed)}</span>
      </button>
    </Tip>
  );
}

// A checkbox, yellow until the branch is merged, then green.
const icons = { unmerged: SquareCheck, "pr-open": Clock, merged: SquareCheck };

/**
 * Whether the worktree's branch is merged, waiting in a pull request, or neither. One status at a
 * time, in the same place: while there are uncommitted lines, those show instead.
 */
export function MergeIndicator({ status }: { status: WorktreeStatus | undefined }) {
  if (!status || status.merge === "none" || status.added + status.removed > 0) return null;
  const state = status.merge;
  const pr = status.pr ? `Pull request #${status.pr.number} in progress` : "Pull request in progress";
  const label = { unmerged: "Not yet merged", "pr-open": pr, merged: "Merged" }[state];
  const Icon = icons[state];
  return (
    <Tip label={label}>
      <span className={clsx("merge", state)} role="img" aria-label={label}>
        <Icon size={12} />
      </span>
    </Tip>
  );
}
