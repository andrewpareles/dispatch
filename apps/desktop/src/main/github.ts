import { execFile } from "node:child_process";
import { adopt, release } from "./children";
import { access, constants } from "node:fs/promises";
import path from "node:path";
import type {
  PendingComment,
  PullRequestComment,
  PullRequestDetails,
  PullRequestState,
  PullRequestSummary,
  ReviewComment,
} from "../shared/types";
import { shellEnv } from "./shellEnv";

let binary: Promise<string> | null = null;

/** The GitHub CLI: the first on the app's PATH, else on the login shell's (an app opened from the Dock doesn't get Homebrew's). */
function ghBinary(): Promise<string> {
  binary ??= (async () => {
    for (const PATH of [process.env.PATH, (await shellEnv()).PATH]) {
      for (const dir of (PATH ?? "").split(path.delimiter).filter(Boolean)) {
        const file = path.join(dir, "gh");
        if (await access(file, constants.X_OK).then(() => true, () => false)) return file;
      }
    }
    return "gh";
  })();
  return binary;
}

/** Runs the GitHub CLI, signed in as the user; rejects with what it said went wrong. */
export async function gh(args: string[], { cwd, input, timeout = 30_000 }: { cwd?: string; input?: string; timeout?: number } = {}): Promise<string> {
  const file = await ghBinary();
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, timeout, env, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      release(child.pid);
      if (!err) return resolve(stdout);
      const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
      reject(new Error(missing ? "The GitHub CLI (gh) isn’t installed." : stderr.trim() || err.message));
    });
    adopt(child.pid, false);
    child.stdin?.end(input);
  });
}

interface Author {
  login: string;
}
const login = (author: Author | null | undefined) => author?.login ?? "ghost";
const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);

interface ListedPullRequest {
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  isDraft: boolean;
  author: Author | null;
  headRefName: string;
  createdAt: string;
  isCrossRepository: boolean;
}

const summary = (pr: Omit<ListedPullRequest, "isCrossRepository">): PullRequestSummary => ({
  number: pr.number,
  title: pr.title,
  url: pr.url,
  state: pr.state,
  isDraft: pr.isDraft,
  author: login(pr.author),
  headRefName: pr.headRefName,
  createdAt: time(pr.createdAt),
});

const listed = new Map<string, { at: number; prs: Promise<PullRequestSummary[]> }>();

/**
 * The newest 200 pull requests of the repository at `repo`, newest first, but not those from
 * forks (their branch names aren't this repository's). Cached for a minute; [] without gh, or
 * when it's signed out or the repository isn't on GitHub.
 */
export function repoPullRequests(repo: string): Promise<PullRequestSummary[]> {
  const cached = listed.get(repo);
  if (cached && Date.now() - cached.at < 60_000) return cached.prs;
  const prs = gh(["pr", "list", "--state", "all", "--limit", "200", "--json", "number,title,url,state,isDraft,author,headRefName,createdAt,isCrossRepository"], {
    cwd: repo,
    timeout: 15_000,
  }).then(
    (out) =>
      (JSON.parse(out) as ListedPullRequest[])
        .filter((pr) => !pr.isCrossRepository)
        .map(summary)
        .sort((a, b) => b.createdAt - a.createdAt),
    () => [],
  );
  listed.set(repo, { at: Date.now(), prs });
  return prs;
}

/** Lists pull requests again next time: one may have been opened or merged, say by an agent. */
export function forgetPullRequests(): void {
  listed.clear();
}

/** A pull request on GitHub (or a GitHub Enterprise host). */
interface PullRequestRef {
  host: string;
  owner: string;
  repo: string;
  number: number;
}

/** The parts of a pull request's URL, if it is one. */
export function parsePullRequestUrl(url: string): PullRequestRef | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:\/|$)/.exec(parsed.pathname);
  if (!match || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) return null;
  return { host: parsed.host, owner: match[1], repo: match[2], number: Number(match[3]) };
}

const repoArg = (ref: PullRequestRef) => (ref.host === "github.com" ? `${ref.owner}/${ref.repo}` : `${ref.host}/${ref.owner}/${ref.repo}`);
const hostArgs = (ref: PullRequestRef) => (ref.host === "github.com" ? [] : ["--hostname", ref.host]);
const apiPath = (ref: PullRequestRef, rest: string) => `repos/${ref.owner}/${ref.repo}/pulls/${ref.number}/${rest}`;

/** `input` as a pull request: its URL, "owner/repo#number", or its number in the repository at `cwd`. */
async function resolvePullRequest(input: string, cwd: string | null): Promise<PullRequestRef> {
  const text = input.trim();
  const url = parsePullRequestUrl(text);
  if (url) return url;
  const short = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(text);
  if (short) return { host: "github.com", owner: short[1], repo: short[2], number: Number(short[3]) };
  const number = /^#?(\d+)$/.exec(text);
  if (!number) throw new Error("That isn’t a pull request: give its number or its URL.");
  if (!cwd) throw new Error("Give the pull request’s URL: there’s no repository here to find its number in.");
  const found = parsePullRequestUrl((JSON.parse(await gh(["pr", "view", number[1], "--json", "url"], { cwd })) as { url: string }).url);
  if (!found) throw new Error("Couldn’t find that pull request.");
  return found;
}

interface ViewedPullRequest extends Omit<ListedPullRequest, "isCrossRepository"> {
  body: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  comments: { id: string; author: Author | null; body: string; createdAt: string }[];
  reviews: { id: string; author: Author | null; body: string; state: string; submittedAt: string | null }[];
}

interface LineComment {
  id: number;
  path: string;
  line: number | null;
  side: string | null;
  body: string;
  created_at: string;
  in_reply_to_id: number | null;
  user: string | null;
}

const REVIEWS = new Set(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"]);

/** A pull request as its page shows it: what it is, its conversation, and its changes with the comments on their lines. */
export async function pullRequest(input: string, cwd: string | null): Promise<PullRequestDetails> {
  const ref = await resolvePullRequest(input, cwd);
  const number = String(ref.number);
  const fields = "number,title,body,url,state,isDraft,author,baseRefName,headRefName,createdAt,additions,deletions,comments,reviews";
  const [view, changes, lines] = await Promise.all([
    gh(["pr", "view", number, "--repo", repoArg(ref), "--json", fields]).then((out) => JSON.parse(out) as ViewedPullRequest),
    // A diff GitHub won't give (too large, say) leaves the rest to see.
    gh(["pr", "diff", number, "--repo", repoArg(ref), "--color", "never"]).then(
      (diff) => ({ diff }),
      (err: Error) => ({ diff: "", diffError: err.message }),
    ),
    gh([
      "api",
      ...hostArgs(ref),
      "--paginate",
      apiPath(ref, "comments?per_page=100"),
      "--jq",
      ".[] | {id, path, line, side, body, created_at, in_reply_to_id, user: .user.login}",
    ]).then((out) => out.split("\n").filter(Boolean).map((line) => JSON.parse(line) as LineComment)),
  ]);

  const conversation: PullRequestComment[] = [
    ...view.comments.map((c) => ({ id: c.id, author: login(c.author), body: c.body, createdAt: time(c.createdAt) })),
    // A review with nothing to say beyond its line comments shows by those.
    ...view.reviews
      .filter((r) => r.body.trim() || (r.state !== "COMMENTED" && r.state !== "PENDING"))
      .map((r) => ({
        id: r.id,
        author: login(r.author),
        body: r.body,
        createdAt: time(r.submittedAt),
        review: REVIEWS.has(r.state) ? (r.state as PullRequestComment["review"]) : undefined,
      })),
  ].sort((a, b) => a.createdAt - b.createdAt);

  const reviewComments: ReviewComment[] = lines
    .map((c) => ({
      id: c.id,
      path: c.path,
      line: c.line,
      side: c.side === "LEFT" ? ("LEFT" as const) : ("RIGHT" as const),
      author: c.user ?? "ghost",
      body: c.body,
      createdAt: time(c.created_at),
      inReplyTo: c.in_reply_to_id ?? undefined,
    }))
    .sort((a, b) => a.createdAt - b.createdAt);

  return {
    ...summary(view),
    body: view.body,
    baseRefName: view.baseRefName,
    additions: view.additions,
    deletions: view.deletions,
    conversation,
    reviewComments,
    ...changes,
  };
}

/** Posts `comments` on the pull request at `url` as one review that comments, neither approving nor asking for changes. */
export async function submitReview(url: string, comments: PendingComment[]): Promise<void> {
  const ref = parsePullRequestUrl(url);
  if (!ref) throw new Error("That isn’t a pull request’s URL.");
  const review = { event: "COMMENT", comments: comments.map(({ path, line, side, body }) => ({ path, line, side, body })) };
  await gh(["api", ...hostArgs(ref), "--method", "POST", apiPath(ref, "reviews"), "--input", "-"], { input: JSON.stringify(review) });
}
