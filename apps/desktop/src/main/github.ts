import { execFile, spawn } from "node:child_process";
import { adopt, exec, release } from "./children";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  GitHubAccount,
  PendingComment,
  PullRequestComment,
  PullRequestDetails,
  PullRequestState,
  PullRequestSummary,
  ReviewComment,
} from "../shared/types";
import { shellEnv } from "./shellEnv";
import { onPath } from "./which";

let binary: Promise<string> | null = null;

/**
 * The GitHub CLI: the first on the app's PATH, else on the login shell's (an app opened from the Dock doesn't get Homebrew's);
 * on Windows, gh.exe.
 */
function ghBinary(): Promise<string> {
  binary ??= (async () => onPath("gh", process.env.PATH) ?? onPath("gh", (await shellEnv()).PATH) ?? "gh")();
  return binary;
}

/**
 * The GitHub CLI's account on github.com: whether the CLI's there and signed in, and as whom. Nothing's asked of GitHub itself,
 * so it's quick, and it's right offline too.
 */
export async function gitHubAccount(): Promise<GitHubAccount> {
  if ((await ghBinary()) === "gh") return { gh: false, signedIn: false, login: null };
  const signedIn = await gh(["auth", "token", "--hostname", "github.com"]).then(() => true, () => false);
  if (!signedIn) return { gh: true, signedIn: false, login: null };
  const login = await gh(["config", "get", "user", "--host", "github.com"]).then((out) => out.trim() || null, () => null);
  return { gh: true, signedIn: true, login };
}

/**
 * Signs the GitHub CLI in to github.com through the browser, as GitHub's device sign-in does: `onCode` gets the one-time code
 * and the page to enter it on. Resolves once it's approved there, and git signs in to GitHub with the account too (pushing a
 * new project's repository needs it); rejects with what went wrong, or with an AbortError once `signal` is aborted.
 */
export async function signInToGitHub(onCode: (code: string, url: string) => void, signal: AbortSignal): Promise<void> {
  const file = await ghBinary();
  // Not run in a terminal, it doesn't ask anything or open the browser itself: it prints the code and the page, and waits.
  const env = { ...process.env, GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    adopt(child.pid, false);
    let said = "";
    let shown = false;
    const read = (chunk: Buffer) => {
      said += chunk.toString();
      const code = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(said)?.[1];
      if (code && !shown) {
        shown = true;
        onCode(code, /https:\/\/\S+/.exec(said.slice(said.indexOf(code)))?.[0] ?? "https://github.com/login/device");
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    const stop = () => child.kill();
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", (err) => reject((err as NodeJS.ErrnoException).code === "ENOENT" ? new Error("The GitHub CLI (gh) isn’t installed.") : err));
    child.on("close", (status) => {
      release(child.pid);
      signal.removeEventListener("abort", stop);
      if (signal.aborted) reject(new DOMException("Signing in was stopped.", "AbortError"));
      else if (status === 0) resolve();
      else reject(new Error(said.trim().split("\n").at(-1) || "Signing in to GitHub didn’t work."));
    });
    child.stdin.end();
  });
  await gh(["auth", "setup-git", "--hostname", "github.com"]);
}

/** Signs the GitHub CLI out of github.com, as Settings' Disconnect does: the app then asks to sign in again. */
export async function signOutOfGitHub(): Promise<void> {
  const login = await gh(["config", "get", "user", "--host", "github.com"]).then((out) => out.trim(), () => "");
  await gh(["auth", "logout", "--hostname", "github.com", ...(login ? ["--user", login] : [])]);
}

/** A GitHub repository's name for a project's: the letters, digits, - _ and . GitHub allows, anything else a hyphen. */
export function repoName(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 100);
  if (!cleaned) throw new Error("A GitHub repository’s name needs a letter or digit.");
  return cleaned;
}

/**
 * A new project's repository: `folder` (its name the repository's), with a first commit (a README with the project's name), and
 * a private repository of that name on the user's GitHub as its origin. If that can't be made, the folder goes again. Then it's
 * pushed to: if that fails, what pushing said (the rest stays made, to push from later), else null.
 */
/** What's made with Dispatch says so: its GitHub App's bot co-authors its commits (shown with the app's avatar on GitHub)... */
export const CO_AUTHOR = "Co-authored-by: void-dispatch[bot] <366858241+void-dispatch[bot]@users.noreply.github.com>";
/** ...and its pull requests' descriptions end with this line. */
export const MADE_WITH = "Made with [Dispatch](https://void-dispatch.com)";

export async function createProjectRepo(name: string, folder: string, github = true): Promise<{ pushError: string | null }> {
  if (existsSync(folder)) throw new Error(`There’s already a folder at ${folder}.`);
  const git = (...args: string[]) => exec("git", args, { cwd: folder }).catch((err: Error & { stderr?: string }) => Promise.reject(new Error(err.stderr?.trim() || err.message)));
  await mkdir(folder, { recursive: true });
  try {
    await git("init", "--initial-branch", "main");
    await writeFile(path.join(folder, "README.md"), `# ${name}\n`);
    await git("add", "README.md");
    await git(...(await identity(folder)), "commit", "--message", `Initial commit\n\n${CO_AUTHOR}`);
    if (github) await gh(["repo", "create", path.basename(folder), "--private", "--source", ".", "--remote", "origin"], { cwd: folder, timeout: 120_000 });
  } catch (err) {
    await rm(folder, { recursive: true, force: true });
    throw err;
  }
  // A local one has nowhere to push.
  if (!github) return { pushError: null };
  return git("push", "--set-upstream", "origin", "main").then(
    () => ({ pushError: null }),
    (err: Error) => ({ pushError: err.message }),
  );
}

/** `-c` options giving a commit an author when git has none (none set, none in the environment): the GitHub account's, with its no-reply address. */
async function identity(folder: string): Promise<string[]> {
  if (await exec("git", ["var", "GIT_COMMITTER_IDENT"], { cwd: folder }).then(() => true, () => false)) return [];
  const user = JSON.parse(await gh(["api", "user"])) as { login: string; id: number; name?: string | null };
  return ["-c", `user.name=${user.name || user.login}`, "-c", `user.email=${user.id}+${user.login}@users.noreply.github.com`];
}

/** Runs the GitHub CLI, signed in as the user; rejects with what it said went wrong. */
export async function gh(args: string[], { cwd, input, timeout = 30_000 }: { cwd?: string; input?: string; timeout?: number } = {}): Promise<string> {
  const file = await ghBinary();
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, timeout, env, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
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
