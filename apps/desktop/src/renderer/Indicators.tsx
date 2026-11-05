import clsx from "clsx";
import { Clock, Square, SquareCheck } from "lucide-react";
import type { MergeState, WorktreeStatus } from "../shared/types";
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

/** A worktree's uncommitted line counts and merge state. */
export function WorktreeIndicators({ status }: { status: WorktreeStatus | undefined }) {
  if (!status) return null;
  const pr = status.pr ? `Pull request #${status.pr.number} in progress` : "Pull request in progress";
  return (
    <span className="indicators">
      <Diff added={status.added} removed={status.removed} label="Uncommitted changes" />
      {status.merge !== "none" && (
        <Merge state={status.merge} label={{ unmerged: "Not yet merged", "pr-open": pr, merged: "Merged" }[status.merge]} />
      )}
    </span>
  );
}

function Diff({ added, removed, label }: { added: number; removed: number; label: string }) {
  if (added === 0 && removed === 0) return null;
  return (
    <Tip label={label}>
      <span className="diff" role="img" aria-label={`${label}: ${added} lines added, ${removed} removed`}>
        <span className="added">+{compact.format(added)}</span>
        <span className="removed">−{compact.format(removed)}</span>
      </span>
    </Tip>
  );
}

const icons = { unmerged: Square, "pr-open": Clock, merged: SquareCheck };

function Merge({ state, label }: { state: Exclude<MergeState, "none">; label: string }) {
  const Icon = icons[state];
  return (
    <Tip label={label}>
      <span className={clsx("merge", state)} role="img" aria-label={label}>
        <Icon size={12} />
      </span>
    </Tip>
  );
}
