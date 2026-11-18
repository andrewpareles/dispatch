import { GitMerge, GitPullRequestArrow, MessageSquare, type LucideIcon } from "lucide-react";
import type { WorktreeStatus } from "../shared/types";
import { usePendingComments } from "./queries";
import { Tip } from "./Tip";

/** What a worktree's pull request needs next: making, its pending comments posted as a review, or merging. */
export type PrAction = { kind: "create" } | { kind: "review"; url: string; count: number } | { kind: "merge"; url: string; number: number };

/**
 * While the worktree has nothing uncommitted: Create PR until its branch has a pull request, then
 * Submit review while comments on it are pending, then Merge PR. Nothing once it's merged.
 */
export function usePrAction(status: WorktreeStatus | undefined): PrAction | null {
  const pr = status?.merge === "pr-open" ? status.pr : undefined;
  const pending = usePendingComments(pr?.url ?? null);
  if (!status || status.added + status.removed > 0) return null;
  if (status.merge === "unmerged") return { kind: "create" };
  if (!pr) return null;
  return pending.length > 0 ? { kind: "review", url: pr.url, count: pending.length } : { kind: "merge", url: pr.url, number: pr.number };
}

/** An action's icon and name. Its color is its kind's (green, amber, purple), in CSS. */
export function prActionLook(action: PrAction): { icon: LucideIcon; label: string } {
  switch (action.kind) {
    case "create":
      return { icon: GitPullRequestArrow, label: "Create PR" };
    case "review":
      return { icon: MessageSquare, label: `Submit review · ${action.count} ${action.count === 1 ? "comment" : "comments"}` };
    case "merge":
      return { icon: GitMerge, label: `Merge PR #${action.number}` };
  }
}

/**
 * In a worktree's row: what its pull request needs next, its icon on its color. Clicking only goes
 * there (the worktree, with its changes or the pull request beside it), where the banner does it.
 */
export function PrActionButton({ status, onOpen }: { status: WorktreeStatus | undefined; onOpen(action: PrAction): void }) {
  const action = usePrAction(status);
  if (!action) return null;
  const { icon: Icon, label } = prActionLook(action);
  return (
    <Tip label={label}>
      <button
        type="button"
        className="pr-action"
        data-kind={action.kind}
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          onOpen(action);
        }}
      >
        <Icon size={12} />
      </button>
    </Tip>
  );
}
