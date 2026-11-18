import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ExternalLink, LoaderCircle, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { getChangeKey, type ChangeData, type FileData } from "react-diff-view";
import type { DiffSide, PendingComment, PullRequestComment, PullRequestDetails, ReviewComment } from "../shared/types";
import { api, errorMessage } from "./api";
import { ChangedFile, diffFiles } from "./DiffView";
import { Markdown } from "./Markdown";
import { PullRequestIcon, pullRequestState } from "./PullRequestIcon";
import { usePendingComments, useSubmitReview } from "./queries";
import { Tip } from "./Tip";
import "./PullRequestView.css";

interface PullRequestViewProps {
  /** null until one's chosen. */
  url: string | null;
  projectId: string | null;
  onChoose(url: string): void;
}

/** A pull request's tab: choosing one, then the pull request much as GitHub shows it, with comments to write on its lines. */
export function PullRequestView({ url, projectId, onChoose }: PullRequestViewProps) {
  return url ? <PullRequestPage url={url} projectId={projectId} /> : <ChoosePullRequest projectId={projectId} onChoose={onChoose} />;
}

/** A pull request by its number or URL, or one of the project's newest. */
function ChoosePullRequest({ projectId, onChoose }: { projectId: string | null; onChoose(url: string): void }) {
  const client = useQueryClient();
  const prs = useQuery({ queryKey: ["prs", projectId], queryFn: () => api.listPullRequests(projectId!), enabled: projectId !== null }).data;
  const [ref, setRef] = useState("");
  const open = useMutation({
    mutationFn: () => api.getPullRequest(ref, projectId),
    onSuccess: (pr) => {
      client.setQueryData(["pr", pr.url], pr);
      onChoose(pr.url);
    },
  });
  return (
    <div className="pr-choose">
      <form
        className="pr-choose-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ref.trim()) open.mutate();
        }}
      >
        <input
          className="pr-choose-input"
          aria-label="Pull request"
          placeholder="A pull request’s number or URL"
          value={ref}
          spellCheck={false}
          autoFocus
          onChange={(e) => setRef(e.target.value)}
        />
        <button type="submit" className="button" disabled={!ref.trim() || open.isPending}>
          Open
        </button>
      </form>
      {open.error && <p className="error">{errorMessage(open.error)}</p>}
      {prs && prs.length > 0 && (
        <ul className="pr-list" aria-label="Pull requests">
          {prs.map((pr) => (
            <li key={pr.url}>
              <button type="button" className="pr-list-item" onClick={() => onChoose(pr.url)}>
                <PullRequestIcon pr={pr} />
                <span className="pr-list-title">{pr.title}</span>
                <span className="pr-list-number">#{pr.number}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PullRequestPage({ url, projectId }: { url: string; projectId: string | null }) {
  const { data: pr, error } = useQuery({
    queryKey: ["pr", url],
    queryFn: () => api.getPullRequest(url, projectId),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
  const files = useMemo(() => (pr ? diffFiles(pr.diff) : []), [pr?.diff]);
  if (!pr) return error ? <p className="error pr-error">{errorMessage(error)}</p> : <LoaderCircle size={16} className="spin pr-loading" />;
  const state = pullRequestState(pr);
  return (
    <div className="pr">
      <header className="pr-header">
        <h2 className="pr-title">
          {pr.title} <span className="pr-number">#{pr.number}</span>
        </h2>
        <div className="pr-meta">
          <span className={clsx("pr-state", state.state)}>
            <PullRequestIcon pr={pr} size={13} />
            {state.label}
          </span>
          <span className="pr-branches">
            <b>{pr.author}</b> · <code>{pr.headRefName}</code> → <code>{pr.baseRefName}</code>
          </span>
          <span className="pr-counts">
            <span className="added">+{pr.additions}</span> <span className="removed">−{pr.deletions}</span>
          </span>
          <Tip label="Open on GitHub">
            <a className="icon-button pr-github" href={pr.url} target="_blank" rel="noreferrer" aria-label="Open on GitHub">
              <ExternalLink size={13} />
            </a>
          </Tip>
        </div>
      </header>
      {/* Where a review happens, as on GitHub: the files, with their comments. */}
      <Tabs.Root className="pr-tabs" defaultValue="files">
        <Tabs.List className="pr-tab-list">
          <Tabs.Trigger value="conversation" className="pr-tab">
            Conversation <span className="pr-tab-count">{pr.conversation.length}</span>
          </Tabs.Trigger>
          <Tabs.Trigger value="files" className="pr-tab">
            Files changed <span className="pr-tab-count">{files.length}</span>
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="conversation" className="pr-tab-content">
          <Conversation pr={pr} />
        </Tabs.Content>
        <Tabs.Content value="files" className="pr-tab-content">
          <FilesChanged pr={pr} files={files} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

/** Its description, then its comments and reviews, oldest first. */
function Conversation({ pr }: { pr: PullRequestDetails }) {
  return (
    <div className="pr-conversation">
      <Comment author={pr.author} createdAt={pr.createdAt} body={pr.body} empty="No description provided." />
      {pr.conversation.map((c) => (
        <Comment key={c.id} author={c.author} createdAt={c.createdAt} body={c.body} review={c.review} />
      ))}
    </div>
  );
}

const VERDICTS: Record<NonNullable<PullRequestComment["review"]>, string> = {
  APPROVED: "approved these changes",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "reviewed",
};

function Comment({ author, createdAt, body, review, empty }: { author: string; createdAt: number; body: string; review?: PullRequestComment["review"]; empty?: string }) {
  return (
    <article className="pr-comment">
      <div className="pr-comment-head">
        <b>{author}</b>
        {review && <span className={clsx("pr-verdict", review.toLowerCase())}>{VERDICTS[review]}</span>}
        <span className="pr-comment-time">{ago(createdAt)}</span>
      </div>
      {body.trim() ? <Markdown text={body} /> : empty && <p className="empty">{empty}</p>}
    </article>
  );
}

/** Where a comment on a line goes: its file, the line on its side, and that line's key in the diff. */
interface Spot {
  path: string;
  line: number;
  side: DiffSide;
  key: string;
}

/** A line's number as GitHub has comments on it: a removed line's old one, any other's new one. */
function spotOf(path: string, change: ChangeData): Spot {
  const key = getChangeKey(change);
  if (change.type === "delete") return { path, line: change.lineNumber, side: "LEFT", key };
  return { path, line: change.type === "insert" ? change.lineNumber : change.newLineNumber, side: "RIGHT", key };
}

/** The key of the line a comment is on, if the diff still has it. */
function keyOf(file: FileData, line: number, side: DiffSide): string | null {
  for (const hunk of file.hunks) {
    for (const change of hunk.changes) {
      const at =
        side === "LEFT"
          ? change.type === "delete"
            ? change.lineNumber
            : change.type === "normal"
              ? change.oldLineNumber
              : null
          : change.type === "insert"
            ? change.lineNumber
            : change.type === "normal"
              ? change.newLineNumber
              : null;
      if (at === line) return getChangeKey(change);
    }
  }
  return null;
}

function byPath<T extends { path: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.path, [...(map.get(item.path) ?? []), item]);
  return map;
}

const noReviewComments: ReviewComment[] = [];
const noPending: PendingComment[] = [];

/**
 * Its files' changes, with the comments on their lines. Clicking a line's number writes a
 * comment on it, kept pending until the review is submitted.
 */
function FilesChanged({ pr, files }: { pr: PullRequestDetails; files: FileData[] }) {
  const pending = usePendingComments(pr.url);
  const submit = useSubmitReview(pr.url);
  const [draft, setDraft] = useState<Spot | null>(null);
  const comments = useMemo(() => byPath(pr.reviewComments), [pr.reviewComments]);
  const pendingByPath = useMemo(() => byPath(pending), [pending]);
  return (
    <div className="pr-files">
      {pending.length > 0 && (
        <div className="pr-review-bar">
          <span className="pr-pending-count">
            {pending.length} pending {pending.length === 1 ? "comment" : "comments"}
          </span>
          <button type="button" className="button primary" disabled={submit.isPending} onClick={() => submit.mutate()}>
            Submit review
          </button>
        </div>
      )}
      {submit.error && <p className="error">{errorMessage(submit.error)}</p>}
      {pr.diffError && <p className="error">{pr.diffError}</p>}
      <div className="changes">
        {files.map((file) => {
          const path = file.type === "delete" ? file.oldPath : file.newPath;
          return (
            <PullRequestFile
              key={`${file.oldPath}\0${file.newPath}`}
              file={file}
              path={path}
              url={pr.url}
              comments={comments.get(path) ?? noReviewComments}
              pending={pendingByPath.get(path) ?? noPending}
              draft={draft?.path === path ? draft : null}
              onDraft={setDraft}
            />
          );
        })}
      </div>
    </div>
  );
}

interface PullRequestFileProps {
  file: FileData;
  path: string;
  url: string;
  comments: ReviewComment[];
  pending: PendingComment[];
  /** A comment being written on one of its lines. */
  draft: Spot | null;
  onDraft(spot: Spot | null): void;
}

const PullRequestFile = memo(function PullRequestFile({ file, path, url, comments, pending, draft, onDraft }: PullRequestFileProps) {
  const lineClick = useCallback((change: ChangeData) => onDraft(spotOf(path, change)), [onDraft, path]);
  const { widgets, outdated } = useMemo(() => {
    const rows = new Map<string, ReactNode[]>();
    const outdated: ReactNode[] = [];
    // A comment goes under its line, or with the outdated ones once its line is gone.
    const place = (key: string | null, node: ReactNode) => (key ? rows.set(key, [...(rows.get(key) ?? []), node]) : outdated.push(node));
    for (const root of comments.filter((c) => c.inReplyTo === undefined || !comments.some((r) => r.id === c.inReplyTo))) {
      const thread = [root, ...comments.filter((c) => c.inReplyTo === root.id)];
      place(root.line === null ? null : keyOf(file, root.line, root.side), <Thread key={root.id} comments={thread} />);
    }
    for (const comment of pending) place(keyOf(file, comment.line, comment.side), <PendingNote key={comment.id} url={url} comment={comment} />);
    if (draft) place(draft.key, <CommentEditor key="draft" url={url} spot={draft} onDone={() => onDraft(null)} />);
    const widgets = Object.fromEntries([...rows].map(([key, nodes]) => [key, <div className="pr-line-comments">{nodes}</div>]));
    return { widgets, outdated };
  }, [file, url, comments, pending, draft, onDraft]);
  return (
    <ChangedFile
      file={file}
      widgets={widgets}
      onLineClick={lineClick}
      footer={
        outdated.length > 0 && (
          <div className="pr-outdated">
            <p className="pr-outdated-label">Outdated</p>
            {outdated}
          </div>
        )
      }
    />
  );
});

function Thread({ comments }: { comments: ReviewComment[] }) {
  return (
    <div className="pr-thread">
      {comments.map((c) => (
        <Comment key={c.id} author={c.author} createdAt={c.createdAt} body={c.body} />
      ))}
    </div>
  );
}

function PendingNote({ url, comment }: { url: string; comment: PendingComment }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.removePendingComment(url, comment.id),
    onSuccess: (left) => client.setQueryData(["pending", url], left),
  });
  return (
    <div className="pr-comment pending">
      <div className="pr-comment-head">
        <span className="pr-pending-badge">Pending</span>
        <Tip label="Delete comment">
          <button type="button" className="icon-button pr-comment-delete" aria-label="Delete comment" disabled={remove.isPending} onClick={() => remove.mutate()}>
            <X size={13} />
          </button>
        </Tip>
      </div>
      <Markdown text={comment.body} />
    </div>
  );
}

function CommentEditor({ url, spot, onDone }: { url: string; spot: Spot; onDone(): void }) {
  const client = useQueryClient();
  const [text, setText] = useState("");
  const add = useMutation({
    mutationFn: () => api.addPendingComment(url, { path: spot.path, line: spot.line, side: spot.side, body: text }),
    onSuccess: (pending) => {
      client.setQueryData(["pending", url], pending);
      onDone();
    },
  });
  const save = () => {
    if (text.trim() && !add.isPending) add.mutate();
  };
  return (
    <form
      className="pr-comment-editor"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <textarea
        aria-label="Comment"
        placeholder="Leave a comment"
        rows={3}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone();
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      {add.error && <p className="error">{errorMessage(add.error)}</p>}
      <div className="pr-comment-editor-buttons">
        <button type="button" className="button" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="button primary" disabled={!text.trim() || add.isPending}>
          Add comment
        </button>
      </div>
    </form>
  );
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const UNITS = [
  ["year", 365 * 86400],
  ["month", 30 * 86400],
  ["week", 7 * 86400],
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
] as const;

/** e.g. "3 days ago". */
function ago(ms: number): string {
  const seconds = (ms - Date.now()) / 1000;
  for (const [unit, size] of UNITS) if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  return "just now";
}
