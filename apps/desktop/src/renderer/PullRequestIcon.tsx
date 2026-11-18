import clsx from "clsx";
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import type { PullRequestSummary } from "../shared/types";

/** A pull request's state, as GitHub draws it: open (green), draft (gray), merged (purple) or closed (red). */
export function pullRequestState(pr: Pick<PullRequestSummary, "state" | "isDraft">) {
  if (pr.state === "MERGED") return { icon: GitMerge, state: "merged", label: "Merged" } as const;
  if (pr.state === "CLOSED") return { icon: GitPullRequestClosed, state: "closed", label: "Closed" } as const;
  if (pr.isDraft) return { icon: GitPullRequestDraft, state: "draft", label: "Draft" } as const;
  return { icon: GitPullRequest, state: "open", label: "Open" } as const;
}

export function PullRequestIcon({ pr, size = 14 }: { pr: Pick<PullRequestSummary, "state" | "isDraft">; size?: number }) {
  const { icon: Icon, state, label } = pullRequestState(pr);
  return <Icon size={size} className={clsx("pr-icon", state)} aria-label={label} />;
}
