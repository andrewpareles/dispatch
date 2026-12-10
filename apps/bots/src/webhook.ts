import { SendMessageBatchCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { APIGatewayProxyStructuredResultV2 as Response, LambdaFunctionURLEvent } from "aws-lambda";
import { installationGitHub, type GitHub } from "./github";
import { env, errorText, log } from "./log";
import { checkName } from "./prompt";
import { normalizeRepo } from "./repo";
import { gitHubAppSecret } from "./secrets";
import { verifySignature } from "./signature";
import { supabaseStore, type Store } from "./supabase";
import type { BotMatch } from "./types";

/**
 * The void-dispatch GitHub App's webhook (a Lambda function URL): a pull request opened, reopened, pushed to or made ready gets a
 * run of each of its project's PR reviewers whose people can read the repository, within the limits. Each run's charged to the
 * pull request's author, whose Dispatch account is found by their GitHub account; a run waits on the queue for the worker, and
 * its check shows on the commit in progress meanwhile. It answers at once: the reviews happen in the worker.
 */

/** The pull request actions that get reviews. A draft waits till it's ready for review. */
const ACTIONS = new Set(["opened", "reopened", "synchronize", "ready_for_review"]);

/** A person's permissions on a repository, as GitHub gives them, that read it: all but none. */
const READ = new Set(["read", "triage", "write", "maintain", "admin"]);

/**
 * The spend limits: the most runs there are of the account charged in a day, and of a pull request (in a project) in an hour,
 * by when they were queued. A bot that would go over either gets no run.
 */
export const LIMITS = {
  account: { runs: 40, hours: 24 },
  pull: { runs: 16, hours: 1 },
} as const;

/** What of a pull_request event the webhook reads. */
interface PullRequestEvent {
  action: string;
  installation?: { id: number };
  repository: { html_url: string };
  pull_request: { number: number; title: string; draft?: boolean; user: { id: number }; head: { sha: string } };
}

export interface WebhookDeps {
  webhookSecret(): Promise<string>;
  store: Store;
  github(installationId: number | null, repo: string): Promise<Pick<GitHub, "permission" | "startCheck">>;
  /** Puts the runs on the queue for the worker, a message each. */
  enqueue(runIds: string[]): Promise<void>;
}

const reply = (statusCode: number, body: Record<string, unknown>): Response => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function handle(event: LambdaFunctionURLEvent, deps: WebhookDeps): Promise<Response> {
  const body = Buffer.from(event.body ?? "", event.isBase64Encoded ? "base64" : "utf8");
  const header = (name: string) => event.headers?.[name];
  if (!verifySignature(await deps.webhookSecret(), body, header("x-hub-signature-256"))) return reply(401, { error: "That isn’t GitHub’s signature." });
  const kind = header("x-github-event");
  if (kind === "ping") return reply(200, { pong: true });
  if (kind !== "pull_request") return reply(200, { ignored: kind ?? "no event" });
  let payload: PullRequestEvent;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return reply(400, { error: "The body isn’t JSON." });
  }
  const pr = payload.pull_request;
  if (!ACTIONS.has(payload.action)) return reply(200, { ignored: payload.action });
  if (pr.draft) return reply(200, { ignored: "draft" });
  const repo = normalizeRepo(payload.repository.html_url);
  if (!repo) return reply(200, { ignored: "repository" });
  const installationId = payload.installation?.id ?? null;
  const matches = await deps.store.botsFor(repo, pr.user.id);
  if (!matches.length) return reply(200, { queued: 0 });
  // GitHub as the app's installation on the repository, got once it's needed.
  let installation: ReturnType<WebhookDeps["github"]> | undefined;
  const github = () => (installation ??= deps.github(installationId, repo));
  // Who may run a bot, then how many runs are left, before anything's written: a bot that doesn't run leaves no run and no check.
  const where = { repo, pr: pr.number };
  const readable = await readableBots(matches, github, where);
  if (!readable.length) return reply(200, { queued: 0 });
  const bots = await withinLimits(readable, deps.store, where);
  await deps.store.addRuns(
    bots.map((bot) => ({ bot_id: bot.bot_id, project_id: bot.project_id, charged_to: bot.charged_to, repo, pr_number: pr.number, pr_title: pr.title, head_sha: pr.head.sha, installation_id: installationId })),
  );
  // Its new runs, and any of its bots' from an earlier delivery of this event that never reached the queue (GitHub sends a failed
  // one again only when asked to): counted against the limits when they were added.
  const runs = await deps.store.waitingRuns(readable.map((bot) => bot.bot_id), pr.head.sha);
  // Each bot's check on the commit; the worker starts any that couldn't be started here.
  const unchecked = runs.filter((run) => !run.check_run_id && run.bot);
  if (unchecked.length) {
    try {
      const app = await github();
      const started = await Promise.allSettled(
        unchecked.map(async (run) => deps.store.updateRun(run.id, { check_run_id: await app.startCheck(repo, checkName(run.bot!), run.head_sha, run.id) })),
      );
      for (const result of started) if (result.status === "rejected") log("couldn’t start a check", { repo, error: errorText(result.reason) });
    } catch (error) {
      log("couldn’t start checks", { repo, error: errorText(error) });
    }
  }
  if (runs.length) await deps.enqueue(runs.map((run) => run.id));
  log("queued", { repo, pr: pr.number, sha: pr.head.sha, runs: runs.length });
  return reply(200, { queued: runs.length });
}

/**
 * The bots whose people can all read the repository: each of a bot's readers (its project's creator, its last editor) has a
 * verified GitHub account whose permission on the repository is read or more. A bot with none, with one who has no verified
 * account, or with one whose permission is none, unknown to GitHub (404) or couldn't be had, is left out. Each login's asked
 * about once.
 */
async function readableBots(bots: BotMatch[], github: () => Promise<Pick<GitHub, "permission">>, where: { repo: string; pr: number }): Promise<BotMatch[]> {
  const answers = new Map<string, Promise<boolean>>();
  const reads = (login: string): Promise<boolean> => {
    // GitHub's logins are the same whatever their case.
    const key = login.toLowerCase();
    let answer = answers.get(key);
    if (!answer) {
      answer = (async () => READ.has(await (await github()).permission(where.repo, login)))().catch((error) => {
        log("couldn’t check a reader’s access", { ...where, login, error: errorText(error) });
        return false;
      });
      answers.set(key, answer);
    }
    return answer;
  };
  const read = await Promise.all(
    bots.map(async (bot) => {
      const readers: unknown[] = Array.isArray(bot.readers) ? bot.readers : [];
      const logins = readers.filter((login): login is string => typeof login === "string" && login !== "");
      if (!readers.length || logins.length < readers.length) return false;
      return (await Promise.all(logins.map(reads))).every(Boolean);
    }),
  );
  return bots.filter((bot, i) => {
    if (!read[i]) log("no run for a bot: its people can’t all read the repository", { ...where, bot: bot.bot_id, project: bot.project_id, readers: bot.readers });
    return read[i];
  });
}

/**
 * Of these bots, in order, the ones the limits (LIMITS) leave a run for: while the account charged has runs left of its day's,
 * and the pull request in the bot's project of its hour's, counting the runs queued already.
 */
async function withinLimits(bots: BotMatch[], store: Store, where: { repo: string; pr: number }): Promise<BotMatch[]> {
  const since = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  // What's left of each account's runs, and of the pull request's in each project.
  const left = async (keys: string[], limit: number, count: (key: string) => Promise<number>) =>
    new Map(await Promise.all([...new Set(keys)].map(async (key) => [key, limit - (await count(key))] as const)));
  const [accounts, pulls] = await Promise.all([
    left(bots.map((bot) => bot.charged_to), LIMITS.account.runs, (account) => store.countRuns({ charged_to: account }, since(LIMITS.account.hours))),
    left(bots.map((bot) => bot.project_id), LIMITS.pull.runs, (project) => store.countRuns({ project_id: project, pr_number: where.pr }, since(LIMITS.pull.hours))),
  ]);
  return bots.filter((bot) => {
    const account = accounts.get(bot.charged_to)!;
    const pull = pulls.get(bot.project_id)!;
    if (account <= 0 || pull <= 0) {
      log("no run for a bot: over a limit", { ...where, bot: bot.bot_id, project: bot.project_id, limit: account <= 0 ? "account" : "pull" });
      return false;
    }
    accounts.set(bot.charged_to, account - 1);
    pulls.set(bot.project_id, pull - 1);
    return true;
  });
}

let sqs: SQSClient | undefined;

/** Up to 10 messages a request, as SQS takes them. */
async function enqueue(runIds: string[]): Promise<void> {
  sqs ??= new SQSClient({});
  for (let i = 0; i < runIds.length; i += 10) {
    const entries = runIds.slice(i, i + 10).map((runId) => ({ Id: runId, MessageBody: JSON.stringify({ runId }) }));
    const sent = await sqs.send(new SendMessageBatchCommand({ QueueUrl: env("QUEUE_URL"), Entries: entries }));
    if (sent.Failed?.length) throw new Error(`SQS didn’t take ${sent.Failed.length} of the runs: ${sent.Failed[0].Message ?? sent.Failed[0].Code}`);
  }
}

export async function handler(event: LambdaFunctionURLEvent): Promise<Response> {
  try {
    return await handle(event, {
      webhookSecret: async () => (await gitHubAppSecret()).webhookSecret,
      store: supabaseStore(),
      github: async (installationId, repo) => installationGitHub(await gitHubAppSecret(), installationId, repo),
      enqueue,
    });
  } catch (error) {
    log("the webhook failed", { error: errorText(error) });
    return reply(500, { error: "The webhook failed: see its log." });
  }
}
