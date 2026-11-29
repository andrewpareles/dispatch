import { GitMerge, GitPullRequestArrow, Merge, MessageSquare, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import type { Worktree, WorktreeStatus } from "../shared/types";
import { errorMessage } from "./api";
import { ErrorNote } from "./ErrorNote";
import { usePendingComments, useProjectStatus, useSubmitReview } from "./queries";

/**
 * What a task needs next: its branches merged into it, then its pull request made, its pending
 * comments posted as a review, or the pull request merged.
 */
export type PrAction =
  | { kind: "branches"; count: number }
  | { kind: "create" }
  | { kind: "review"; url: string; count: number }
  | { kind: "merge"; url: string; number: number };

/**
 * While the task has nothing uncommitted: Merge branches while it has `unmerged` branches with work
 * it hasn't taken in; then Create PR until its branch has a pull request, then Submit review while
 * comments on it are pending, then Merge PR. Nothing once it's merged.
 */
export function usePrAction(status: WorktreeStatus | undefined, unmerged = 0): PrAction | null {
  const pr = status?.merge === "pr-open" ? status.pr : undefined;
  const pending = usePendingComments(pr?.url ?? null);
  if (!status || status.added + status.removed > 0) return null;
  if (unmerged > 0) return { kind: "branches", count: unmerged };
  if (status.merge === "unmerged") return { kind: "create" };
  if (!pr) return null;
  return pending.length > 0 ? { kind: "review", url: pr.url, count: pending.length } : { kind: "merge", url: pr.url, number: pr.number };
}

/** An action's icon and name. Its color is its kind's (green, amber, purple), in CSS. */
export function prActionLook(action: PrAction): { icon: LucideIcon; label: string; className?: string } {
  switch (action.kind) {
    case "branches":
      return { icon: Merge, label: action.count === 1 ? "Merge 1 branch" : `Merge ${action.count} branches`, className: "merge-icon" };
    case "create":
      return { icon: GitPullRequestArrow, label: "Create PR" };
    case "review":
      return { icon: MessageSquare, label: `Submit review · ${action.count} ${action.count === 1 ? "comment" : "comments"}` };
    case "merge":
      return { icon: GitMerge, label: `Merge PR #${action.number}` };
  }
}

/** What the task's next steps ask its agent to do. */
export interface PrActions {
  mergeBranches(): void;
  createPr(): void;
  mergePr(number: number): void;
}

/**
 * Floating over the input box, as a suggestion: what the task needs next, on its color. Clicked,
 * it asks the task's agent to do it, or posts the pending review.
 */
export function PrSuggestion({ projectId, task, branches, actions }: { projectId: string; task: string; branches: Worktree[]; actions: PrActions }) {
  const statuses = useProjectStatus(projectId);
  // Its branches with work it hasn't taken in yet.
  const unmerged = useMemo(() => branches.filter((w) => statuses?.[w.path]?.merge === "unmerged").length, [branches, statuses]);
  const action = usePrAction(statuses?.[task], unmerged);
  const submit = useSubmitReview(action?.kind === "review" ? action.url : null);
  if (!action) return null;
  const { icon: Icon, label, className } = prActionLook(action);
  const run = () => {
    if (action.kind === "branches") actions.mergeBranches();
    else if (action.kind === "create") actions.createPr();
    else if (action.kind === "merge") actions.mergePr(action.number);
    else submit.mutate();
  };
  return (
    <>
      <button type="button" className="pr-suggestion" data-kind={action.kind} disabled={action.kind === "review" && submit.isPending} onClick={run}>
        <Icon size={13} className={className} />
        <span className="label">{label}</span>
      </button>
      {action.kind === "review" && submit.error && <ErrorNote>{errorMessage(submit.error)}</ErrorNote>}
    </>
  );
}

/**
 * In a task's row: what it needs next, its icon in its color. Only shown, with no tooltip: clicking
 * it is clicking the row, which opens the task, where the suggestion over the input box does it.
 */
export function PrActionIcon({ status, unmerged }: { status: WorktreeStatus | undefined; unmerged: number }) {
  const action = usePrAction(status, unmerged);
  if (!action) return null;
  const { icon: Icon, label, className } = prActionLook(action);
  return (
    <span className="pr-action" data-kind={action.kind} role="img" aria-label={label}>
      <Icon size={12} className={className} />
    </span>
  );
}
