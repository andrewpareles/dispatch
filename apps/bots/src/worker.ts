import { ChangeMessageVisibilityCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent } from "aws-lambda";
import { askForReview, bedrockConverse, credits, type Converse } from "./bedrock";
import { DIFF_BUDGET, trimDiff } from "./diff";
import { installationGitHub, type GitHub } from "./github";
import { env, errorText, log } from "./log";
import { checkName, commentBody, pullRequestMessage, systemPrompt } from "./prompt";
import { gitHubAppSecret } from "./secrets";
import { supabaseStore, type Store } from "./supabase";
import type { RunStatus } from "./types";

/**
 * The worker (an SQS-fed Lambda, a message at a time): reviews one run's pull request with its bot. It reads the pull request
 * and its diff as the app's installation, asks Claude on Bedrock for the bot's verdict, finishes the bot's check with it and,
 * on a fail, comments on the pull request; then saves the run, with its tokens and credits.
 */

/** Deliveries of a run's message before the run is given up on, as errored: the queue's dead-letter queue takes it after these (infra/stack.ts). */
export const MAX_RECEIVES = 3;

/** A run another worker started less than this long ago is its: longer than a worker runs (10 minutes). */
const RUNNING_MS = 11 * 60_000;

const DONE = new Set<RunStatus>(["passed", "failed", "errored", "skipped"]);

/** All an errored run's check says, on the pull request for anyone who can see it: why is in the run (its error) and the log. */
export const COULDNT_REVIEW = "Couldn’t review this pull request";

export interface WorkerDeps {
  store: Store;
  github(installationId: number | null, repo: string): Promise<GitHub>;
  converse: Converse;
  modelId: string;
}

const now = () => new Date().toISOString();

/**
 * Reviews the run, this the `receives`th time its message has come. Done already, or being done by another worker, it's left as
 * it is. On an error it's queued again and the error thrown, so SQS sends it again; the last time, it's errored instead (the
 * error kept in the run), and its check finished as neutral, saying only that it couldn't review the pull request. What it
 * posts on GitHub is neutralized there (github.ts), and the run keeps the review as Claude wrote it.
 */
export async function runReview(runId: string, receives: number, deps: WorkerDeps): Promise<void> {
  const run = await deps.store.run(runId);
  if (!run?.bot) return log("no such run: its bot was deleted, with its runs", { runId });
  if (DONE.has(run.status)) return log("done already", { runId, status: run.status });
  if (run.status === "running" && run.started_at && Date.now() - Date.parse(run.started_at) < RUNNING_MS) return log("another worker has it", { runId });
  const bot = run.bot;
  await deps.store.updateRun(run.id, { status: "running", started_at: now(), model: deps.modelId });
  let github: GitHub | undefined;
  let checkId = run.check_run_id;
  try {
    github = await deps.github(run.installation_id, run.repo);
    const pr = await github.pull(run.repo, run.pr_number);
    const moot =
      pr.state !== "open" ? "The pull request was closed before it was reviewed."
      : pr.head.sha !== run.head_sha ? "A newer commit is reviewed instead."
      : !bot.enabled ? "The bot was turned off."
      : null;
    if (moot) {
      if (checkId) await github.finishCheck(run.repo, checkId, "skipped", "Skipped", moot);
      await deps.store.updateRun(run.id, { status: "skipped", summary: moot, error: null, finished_at: now() });
      return;
    }
    if (!checkId) {
      checkId = await github.startCheck(run.repo, checkName(bot), run.head_sha, run.id);
      await deps.store.updateRun(run.id, { check_run_id: checkId });
    }
    const diff = trimDiff(await github.diff(run.repo, run.pr_number, DIFF_BUDGET));
    const { review, inputTokens, outputTokens } = await askForReview(deps.converse, { modelId: deps.modelId, system: systemPrompt(bot, run.repo), user: pullRequestMessage(pr, diff) });
    const passed = review.verdict === "pass";
    await github.finishCheck(run.repo, checkId, passed ? "success" : "failure", review.summary, review.comment);
    const commentUrl = passed ? null : await github.comment(run.repo, run.pr_number, commentBody(bot.color, review));
    await deps.store.updateRun(run.id, {
      status: passed ? "passed" : "failed",
      summary: review.summary,
      comment: review.comment,
      comment_url: commentUrl,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      credits: credits(inputTokens, outputTokens),
      error: null,
      finished_at: now(),
    });
    log("reviewed", { runId, verdict: review.verdict, inputTokens, outputTokens });
  } catch (error) {
    const said = errorText(error);
    if (receives < MAX_RECEIVES) {
      await deps.store.updateRun(run.id, { status: "queued", attempt: run.attempt + 1, error: said });
      throw error;
    }
    await deps.store.updateRun(run.id, { status: "errored", attempt: run.attempt + 1, error: said, finished_at: now() });
    if (github && checkId) await github.finishCheck(run.repo, checkId, "neutral", COULDNT_REVIEW, COULDNT_REVIEW).catch((err) => log("couldn’t finish the check", { runId, error: errorText(err) }));
    log("errored", { runId, error: said });
  }
}

let sqs: SQSClient | undefined;
let converse: Converse | undefined;

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const failures: SQSBatchItemFailure[] = [];
  for (const record of event.Records) {
    let runId: unknown;
    try {
      runId = JSON.parse(record.body).runId;
    } catch {}
    if (typeof runId !== "string") {
      log("not a run’s message", { body: record.body.slice(0, 200) });
      continue;
    }
    const receives = Number(record.attributes.ApproximateReceiveCount) || 1;
    try {
      converse ??= bedrockConverse(process.env.BEDROCK_REGION || undefined);
      await runReview(runId, receives, {
        store: supabaseStore(),
        github: async (installationId, repo) => installationGitHub(await gitHubAppSecret(), installationId, repo),
        converse,
        modelId: env("MODEL_ID"),
      });
    } catch (error) {
      log("the run failed: it’ll be tried again", { runId, receives, error: errorText(error) });
      failures.push({ itemIdentifier: record.messageId });
      // Tried again in 30 seconds, then a minute: not once the queue's hour-long visibility timeout is up.
      sqs ??= new SQSClient({});
      await sqs
        .send(new ChangeMessageVisibilityCommand({ QueueUrl: env("QUEUE_URL"), ReceiptHandle: record.receiptHandle, VisibilityTimeout: 30 * 2 ** (receives - 1) }))
        .catch((err) => log("couldn’t bring the retry forward", { runId, error: errorText(err) }));
    }
  }
  return { batchItemFailures: failures };
}
