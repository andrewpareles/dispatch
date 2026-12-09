import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import type { LambdaFunctionURLEvent } from "aws-lambda";
import type { BotMatch } from "../src/types";
import { handle, LIMITS, type WebhookDeps } from "../src/webhook";
import { bot, fakeGitHub, fakeStore, newRun } from "./fakes";

const SECRET = "webhook secret";

/** A delivery from GitHub: its event, its body and its signature (by `secret`). */
function delivery(kind: string, payload: unknown, { secret = SECRET, base64 = false } = {}): LambdaFunctionURLEvent {
  const body = JSON.stringify(payload);
  return {
    headers: { "x-github-event": kind, "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "content-type": "application/json" },
    body: base64 ? Buffer.from(body).toString("base64") : body,
    isBase64Encoded: base64,
  } as unknown as LambdaFunctionURLEvent;
}

const pullRequest = (action = "opened", pr: Record<string, unknown> = {}) => ({
  action,
  installation: { id: 77 },
  repository: { html_url: "https://github.com/Acme/App", full_name: "Acme/App" },
  pull_request: { number: 12, title: "Add a parser", draft: false, user: { id: 4242, login: "ada" }, head: { sha: "sha-1" }, ...pr },
});

const BOTS = [bot("bot-red", "red", "Tests"), bot("bot-teal", "teal", "Docs")];
// Each made in a project ada made, and last changed by grace.
const MATCHES: BotMatch[] = BOTS.map((b) => ({ bot_id: b.id, project_id: b.project_id, name: b.name, color: b.color, charged_to: "ada-account", readers: ["ada", "grace"] }));
/** Who can read acme/app, as GitHub has it. */
const ACCESS = { ada: "admin", grace: "read" };

function setUp(matches = MATCHES, { failChecks = false, access = ACCESS as Record<string, string | Error> } = {}) {
  const { store, runs, updates } = fakeStore(matches, BOTS);
  const { github, done } = fakeGitHub({}, access);
  const asked: { botsFor: [string, number][]; github: [number | null, string][]; enqueued: string[][] } = { botsFor: [], github: [], enqueued: [] };
  const botsFor = store.botsFor;
  const deps: WebhookDeps = {
    webhookSecret: async () => SECRET,
    store: { ...store, botsFor: async (repo, author) => (asked.botsFor.push([repo, author]), botsFor(repo, author)) },
    github: async (installationId, repo) => {
      asked.github.push([installationId, repo]);
      return failChecks ? { ...github, startCheck: async () => Promise.reject(new Error("no checks permission")) } : github;
    },
    enqueue: async (ids) => void asked.enqueued.push(ids),
  };
  return { deps, runs, updates, done, asked };
}

const queued = async (deps: WebhookDeps, payload = pullRequest()) => JSON.parse((await handle(delivery("pull_request", payload), deps)).body!);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

test("a delivery without GitHub's signature is refused", async () => {
  const { deps, asked } = setUp();
  const response = await handle(delivery("pull_request", pullRequest(), { secret: "someone else's" }), deps);
  assert.equal(response.statusCode, 401);
  const unsigned = { ...delivery("pull_request", pullRequest()), headers: { "x-github-event": "pull_request" } } as unknown as LambdaFunctionURLEvent;
  assert.equal((await handle(unsigned, deps)).statusCode, 401);
  assert.deepEqual(asked.botsFor, []);
});

test("a ping is answered, and other events are let be", async () => {
  const { deps, asked } = setUp();
  assert.deepEqual(JSON.parse((await handle(delivery("ping", { zen: "Keep it logically awesome." }), deps)).body!), { pong: true });
  assert.deepEqual(JSON.parse((await handle(delivery("issues", { action: "opened" }), deps)).body!), { ignored: "issues" });
  assert.deepEqual(asked.botsFor, []);
});

test("only opened, reopened, pushed-to and ready pull requests are reviewed, and not drafts", async () => {
  const { deps, asked } = setUp();
  for (const action of ["closed", "edited", "labeled", "review_requested"]) {
    assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest(action)), deps)).body!), { ignored: action });
  }
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest("opened", { draft: true })), deps)).body!), { ignored: "draft" });
  assert.deepEqual(asked.botsFor, []);
  for (const action of ["opened", "reopened", "synchronize", "ready_for_review"]) {
    assert.equal((await handle(delivery("pull_request", pullRequest(action, { head: { sha: `sha-${action}` } })), deps)).statusCode, 200);
  }
  assert.equal(asked.botsFor.length, 4);
});

test("an opened pull request gets a run of each bot, charged to its author, a check each, and a message each", async () => {
  const { deps, runs, done, asked } = setUp();
  const response = await handle(delivery("pull_request", pullRequest()), deps);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body!), { queued: 2 });
  assert.deepEqual(asked.botsFor, [["github.com/acme/app", 4242]]);
  assert.deepEqual(
    runs.map((run) => [run.bot_id, run.charged_to, run.repo, run.pr_number, run.pr_title, run.head_sha, run.installation_id, run.status]),
    [
      ["bot-red", "ada-account", "github.com/acme/app", 12, "Add a parser", "sha-1", 77, "queued"],
      ["bot-teal", "ada-account", "github.com/acme/app", 12, "Add a parser", "sha-1", 77, "queued"],
    ],
  );
  assert.deepEqual(asked.github, [[77, "github.com/acme/app"]]);
  assert.deepEqual(
    done.checks.map((check) => check.name),
    ["red-bot · Tests", "teal-bot · Docs"],
  );
  assert.deepEqual(
    runs.map((run) => run.check_run_id),
    [1001, 1002],
  );
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"]]);
});

test("the same delivery again adds no runs and starts no checks, but queues the runs still waiting", async () => {
  const { deps, runs, done, asked } = setUp();
  await handle(delivery("pull_request", pullRequest()), deps);
  runs[0].status = "running";
  await handle(delivery("pull_request", pullRequest()), deps);
  assert.equal(runs.length, 2);
  assert.equal(done.checks.length, 2);
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"], ["run-2"]]);
});

test("an author with no Dispatch account, or no bots for the repository, gets none", async () => {
  const { deps, asked } = setUp([]);
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest()), deps)).body!), { queued: 0 });
  assert.deepEqual(asked.enqueued, []);
  assert.deepEqual(asked.github, []);
});

test("runs are queued even when their checks can't be started (the worker starts them)", async () => {
  const { deps, runs, asked } = setUp(MATCHES, { failChecks: true });
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest()), deps)).body!), { queued: 2 });
  assert.deepEqual(
    runs.map((run) => run.check_run_id),
    [null, null],
  );
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"]]);
});

test("a body Lambda gives in base64 is read as GitHub signed it", async () => {
  const { deps } = setUp();
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest(), { base64: true }), deps)).body!), { queued: 2 });
});

test("a bot whose people can't all read the repository gets no run, no check and no message; the others do", async () => {
  // red's last changed by eve, who can't read acme/app; teal's by someone with no verified GitHub account
  const matches = [{ ...MATCHES[0], readers: ["ada", "eve"] }, { ...MATCHES[1], readers: ["ada", null] }];
  const { deps, runs, done, asked } = setUp(matches, { access: { ...ACCESS, eve: "none" } });
  assert.deepEqual(await queued(deps), { queued: 0 });
  assert.deepEqual([runs, done.checks, asked.enqueued], [[], [], []]);
  // with grace, who can, red runs; teal still doesn't
  const again = setUp([MATCHES[0], matches[1]]);
  assert.deepEqual(await queued(again.deps), { queued: 1 });
  assert.deepEqual(
    again.runs.map((run) => run.bot_id),
    ["bot-red"],
  );
  assert.deepEqual(
    again.done.checks.map((check) => check.name),
    ["red-bot · Tests"],
  );
  assert.deepEqual(again.asked.enqueued, [["run-1"]]);
});

test("read, triage, write, maintain or admin reads the repository; none, a login GitHub doesn't know, or an error doesn't", async () => {
  const cases: [string | Error | undefined, number][] = [
    ["read", 2],
    ["triage", 2],
    ["write", 2],
    ["maintain", 2],
    ["admin", 2],
    ["none", 0],
    [undefined, 0],
    [new Error("GitHub: GET /repos/acme/app/collaborators/grace/permission answered 502: Bad Gateway"), 0],
  ];
  for (const [permission, runs] of cases) {
    const { deps, done, asked } = setUp(MATCHES, { access: permission === undefined ? { ada: "admin" } : { ada: "admin", grace: permission } });
    assert.deepEqual(await queued(deps), { queued: runs }, String(permission));
    assert.equal(done.checks.length, runs, String(permission));
    assert.equal(asked.enqueued.length, runs ? 1 : 0, String(permission));
  }
});

test("a bot with no readers, or one with no verified GitHub account, gets no run, and GitHub isn't asked", async () => {
  for (const readers of [[], [null, "ada"], ["ada", ""], undefined]) {
    const { deps, runs, done, asked } = setUp([{ ...MATCHES[0], readers: readers as BotMatch["readers"] }]);
    assert.deepEqual(await queued(deps), { queued: 0 }, JSON.stringify(readers));
    assert.deepEqual([runs, done.permissions, asked.github], [[], [], []], JSON.stringify(readers));
  }
});

test("each reader's access is asked about once a delivery, whatever their login's case", async () => {
  const { deps, done } = setUp([{ ...MATCHES[0], readers: ["ada", "Grace"] }, { ...MATCHES[1], readers: ["ADA", "grace"] }]);
  assert.deepEqual(await queued(deps), { queued: 2 });
  assert.deepEqual(done.permissions, ["ada", "Grace"]);
  // and again for the next delivery: it may have changed
  await queued(deps, pullRequest("synchronize", { head: { sha: "sha-2" } }));
  assert.deepEqual(done.permissions, ["ada", "Grace", "ada", "Grace"]);
});

test(`an account's charged for ${LIMITS.account.runs} runs a day at most: a bot that would go over gets none`, async () => {
  const { deps, runs, done, asked } = setUp();
  // all but one of the account's runs for the day, on other pull requests; and what doesn't count: a run from before then, another account's
  for (let i = 0; i < LIMITS.account.runs - 1; i++) runs.push(newRun({ id: `earlier-${i}`, bot_id: "bot-red", project_id: "project-2", pr_number: 100 + i, charged_to: "ada-account", head_sha: `earlier-${i}`, status: "passed", queued_at: ago(30 * (i + 1)) }));
  runs.push(newRun({ id: "yesterday", bot_id: "bot-red", project_id: "project-2", charged_to: "ada-account", head_sha: "yesterday", queued_at: ago(25 * 60) }));
  runs.push(newRun({ id: "grace's", bot_id: "bot-red", project_id: "project-2", charged_to: "grace-account", head_sha: "grace's", queued_at: ago(5) }));
  assert.deepEqual(await queued(deps), { queued: 1 });
  const added = runs.filter((run) => run.head_sha === "sha-1");
  assert.deepEqual(
    added.map((run) => [run.bot_id, run.charged_to]),
    [["bot-red", "ada-account"]],
  );
  assert.deepEqual(
    done.checks.map((check) => check.name),
    ["red-bot · Tests"],
  );
  assert.deepEqual(asked.enqueued, [[added[0].id]]);
  // at the limit, a push gets none
  assert.deepEqual(await queued(deps, pullRequest("synchronize", { head: { sha: "sha-2" } })), { queued: 0 });
  assert.equal(runs.filter((run) => run.head_sha === "sha-2").length, 0);
  assert.equal(done.checks.length, 1);
});

test(`a project's pull request gets ${LIMITS.pull.runs} runs an hour at most: a bot that would go over gets none`, async () => {
  const { deps, runs, done } = setUp();
  // all but one of the pull request's runs for the hour, of earlier commits; and what doesn't count: a run from before then, another pull request's, another project's
  for (let i = 0; i < LIMITS.pull.runs - 1; i++) runs.push(newRun({ id: `earlier-${i}`, bot_id: i % 2 ? "bot-red" : "bot-teal", charged_to: "ada-account", head_sha: `earlier-${i}`, status: "skipped", queued_at: ago(3 * (i + 1)) }));
  runs.push(newRun({ id: "an hour ago", bot_id: "bot-red", charged_to: "ada-account", head_sha: "an hour ago", queued_at: ago(61) }));
  runs.push(newRun({ id: "#13", bot_id: "bot-red", charged_to: "ada-account", pr_number: 13, head_sha: "#13", queued_at: ago(5) }));
  runs.push(newRun({ id: "project-2's", bot_id: "bot-red", project_id: "project-2", charged_to: "ada-account", head_sha: "project-2's", queued_at: ago(5) }));
  assert.deepEqual(await queued(deps), { queued: 1 });
  assert.deepEqual(
    runs.filter((run) => run.head_sha === "sha-1").map((run) => run.bot_id),
    ["bot-red"],
  );
  assert.equal(done.checks.length, 1);
  assert.deepEqual(await queued(deps, pullRequest("synchronize", { head: { sha: "sha-2" } })), { queued: 0 });
  assert.equal(runs.filter((run) => run.head_sha === "sha-2").length, 0);
});

test("the same delivery again at a limit adds no runs, but queues those still waiting (counted when they were added)", async () => {
  const { deps, runs, done, asked } = setUp();
  await queued(deps);
  for (let i = 0; i < LIMITS.account.runs - 2; i++) runs.push(newRun({ id: `earlier-${i}`, bot_id: "bot-red", project_id: "project-2", pr_number: 100 + i, charged_to: "ada-account", head_sha: `earlier-${i}`, status: "passed", queued_at: ago(i + 1) }));
  assert.deepEqual(await queued(deps), { queued: 2 });
  assert.equal(runs.filter((run) => run.head_sha === "sha-1").length, 2);
  assert.equal(done.checks.length, 2);
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"], ["run-1", "run-2"]]);
});
