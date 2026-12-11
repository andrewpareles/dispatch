import { GitMerge, GitPullRequestArrow, Merge, MessageSquare, type LucideIcon } from "lucide-react";
import type { Worktree, WorktreeStatus } from "../shared/types";
import { useErrorPopup } from "./ui/ErrorPopups";
import { usePendingComments, useProjectStatus, useSubmitReview } from "./queries";

/** What the task's next steps ask its agent to do. */
interface PrActions {
  mergeBranches: () => void;
  createPr: () => void;
  mergePr: (number: number) => void;
}

/** A task's next step: its kind (its color, in CSS), icon and name, and what doing it does. */
interface Step {
  kind: "branches" | "create" | "review" | "merge";
  icon: LucideIcon;
  label: string;
  run: () => void;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * While the task has nothing uncommitted: Merge branches while it has `unmerged` branches with work it hasn't taken in, then
 * Create PR until its branch has a pull request, then Submit review while comments on it are pending, then Merge PR. Nothing
 * once it's merged.
 */
function nextStep(status: WorktreeStatus | undefined, unmerged: number, pending: number, actions: PrActions & { submit: () => void }): Step | null {
  if (!status || status.added + status.removed > 0) return null;
  if (unmerged > 0) return { kind: "branches", icon: Merge, label: `Merge ${plural(unmerged, "branch", "branches")}`, run: actions.mergeBranches };
  if (status.merge === "unmerged") return { kind: "create", icon: GitPullRequestArrow, label: "Create PR", run: actions.createPr };
  const pr = status.merge === "pr-open" ? status.pr : undefined;
  if (!pr) return null;
  if (pending > 0) return { kind: "review", icon: MessageSquare, label: `Submit review · ${plural(pending, "comment", "comments")}`, run: actions.submit };
  return { kind: "merge", icon: GitMerge, label: `Merge PR #${pr.number}`, run: () => actions.mergePr(pr.number) };
}

/** Floating over the input box, as a suggestion: what the task needs next, on its color. Clicked, its agent's asked to do it, or the review's posted. */
export function PrSuggestion({ projectId, task, branches, actions }: { projectId: string; task: string; branches: Worktree[]; actions: PrActions }) {
  const statuses = useProjectStatus(projectId);
  const status = statuses?.[task];
  const url = status?.merge === "pr-open" ? (status.pr?.url ?? null) : null;
  const pending = usePendingComments(url).length;
  const submit = useSubmitReview(url);
  useErrorPopup(submit.error, "Couldn’t submit the review");
  const unmerged = branches.filter((w) => statuses?.[w.path]?.merge === "unmerged").length;
  const step = nextStep(status, unmerged, pending, { ...actions, submit: () => submit.mutate() });
  if (!step) return null;
  return (
    <button type="button" className="pr-suggestion" data-kind={step.kind} disabled={step.kind === "review" && submit.isPending} onClick={step.run}>
      <step.icon size={13} className={step.kind === "branches" ? "merge-icon" : undefined} />
      <span className="label">{step.label}</span>
    </button>
  );
}
