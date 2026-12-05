// Spec mode's revoking and Resume in the built app, hidden, driven through the mock model (--mock-ai):
// each item's state and what its line shows of it, whether a reply runs, and the chat as saved, as the
// user revokes items with no reply going and while one works on that item or another (an item has no
// Pause or Resume of its own); Resume over the input box once a reply's cut short with items left (none
// once one ends as the agent ended it), which sends [keep going] (once, though double-clicked); and what
// follows a reply stopped for an item revoked. Usage: node e2e/spec-revoke.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "spec-revoke");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
}

// ---- a scratch repo with a worktree, a chat in it, spec mode, commands run without asking
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "spec" }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Revokes", createdAt: at, updatedAt: at, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Revokes", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "Ok.", parts: [{ type: "text", text: "Ok.", state: "done" }], createdAt: at + 1 },
    ],
  }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const userTexts = () => saved().messages.filter((m) => m.role === "user").map((m) => m.text);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
const tools = (...calls) => calls.map(([name, input]) => tool(name, input)).join("\n");
const status = (id, state) => ["item_status", { id, status: state }];
const sleepFor = (seconds) => ["bash", { command: `sleep ${seconds}` }];
/** Whether the chat has a `sleep` command that ran to its end. */
const slept = (seconds) => saved().messages.some((m) => (m.parts ?? []).some((p) => p.type === "tool-bash" && p.input?.command === `sleep ${seconds}` && p.state === "output-available"));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await page.locator(".spec").waitFor({ timeout: 10000 });

  const item = (n) => page.locator(".spec .spec-item", { has: page.locator(`.spec-id:text-is("${n}")`) });
  /** Item `n`'s state as read from the chat, and what its line shows of it. */
  const look = (n) =>
    item(n).evaluate((el) => ({ state: el.dataset.state, shows: el.querySelector(".spec-state")?.getAttribute("aria-label") ?? null }), null, { timeout: 2000 }).catch(() => null);
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** Whether a reply's going within `ms`. */
  const starts = (ms) => until(replying, ms).then(Boolean);
  const settled = () => until(async () => !(await replying()), 25000);
  const add = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  /** Item `n`'s button `name` (Reply, Revoke), shown as the item's hovered. */
  const button = async (n, name) => {
    await item(n).locator(".spec-line").hover();
    return item(n).getByRole("button", { name });
  };
  const sent = async (text) => until(() => userTexts().at(-1) === text, 5000);
  // A stopped spec's Resume, over the input box.
  const resume = page.locator('.composer-suggestion .pr-suggestion[data-kind="resume"]');

  // ---- an item the agent never says it's on, its reply ended as the agent ended it: in line, its line showing it paused; no
  // Resume, as nothing was cut short
  await add(tool("bash", { command: "true" }));
  await item(1).waitFor({ timeout: 10000 });
  await starts(5000);
  await settled();
  check(
    same(await look(1), { state: "queued", shows: "Paused" }) && (await resume.count()) === 0,
    "an item not done, its reply ended as the agent ended it: its line shows it paused, and no Resume (nothing was cut short)",
    { look: await look(1), resume: await resume.count() },
  );

  // ---- a reply the user stops partway, with item 1 left to do: Resume over the input box
  await add(`[text 1] ${tool("bash", { command: "sleep 6" })}`);
  await starts(5000);
  await sleep(1000);
  await page.click('.thread-composer button[aria-label="Stop"]');
  await settled();
  check(
    same(await look(1), { state: "queued", shows: "Paused" }) && (await resume.count()) === 1,
    "a reply stopped partway, with item 1 left to do: its line shows it paused, and Resume shows over the input box",
    { look: await look(1), resume: await resume.count() },
  );

  // ---- Resume: [keep going], once though double-clicked; a reply starts, the item spinning while it runs, and no Resume meanwhile
  const before = userTexts().length;
  await resume.dblclick();
  const startedForResume = await starts(5000);
  const during = { look: await look(1), resume: await resume.count() };
  await settled();
  await sleep(500);
  const kept = userTexts().slice(before);
  check(
    startedForResume && same(kept, ["[keep going]"]) && same(during, { look: { state: "queued", shows: "In progress" }, resume: 0 }),
    "Resume sends [keep going], once though double-clicked: a reply starts, the item spinning while it runs, no Resume meanwhile",
    { started: startedForResume, kept, during },
  );
  check(
    same(await look(1), { state: "queued", shows: "Paused" }) && (await resume.count()) === 0,
    "the reply over, as the agent ended it: in line, its line showing it paused, and no Resume",
    { look: await look(1), resume: await resume.count() },
  );

  // Item 1 out of the way (revoked with no reply going: none starts), so the next stops leave nothing to do.
  await (await button(1, "Revoke")).click();
  await sent("[revoke 1]");
  const startedForRevoke = await starts(2500);
  check(
    !startedForRevoke && same(await look(1), { state: "revoked", shows: "Revoked" }) && (await resume.count()) === 0,
    "revoked with no reply going: no reply starts, and with nothing left, no Resume",
    { started: startedForRevoke, look: await look(1), resume: await resume.count() },
  );

  // ---- revoking the item a reply's on (it said so): the reply stops then and there; with nothing else to do, none follows
  await add(tools(status(2, "in_progress"), sleepFor(8), status(2, "done")));
  await until(async () => (await look(2))?.state === "in_progress", 10000);
  check(same(await look(2), { state: "in_progress", shows: "In progress" }), "the item a reply says it's on spins", await look(2));
  await (await button(2, "Revoke")).click();
  const revokedAt = Date.now();
  await until(async () => !(await replying()), 8000);
  const tookToStop = Date.now() - revokedAt;
  const followed = await starts(2500);
  check(
    tookToStop < 2500 && !slept(8) && same(await look(2), { state: "revoked", shows: "Revoked" }) && !followed,
    "revoking the item a reply's on stops the reply at once, not when its command ends; nothing's left, so no reply follows",
    { tookToStop, slept: slept(8), look: await look(2), followed },
  );
  const stillSpinning = await until(async () => (await page.locator(".spec .spec-state.spin").count()) === 0, 3000);
  check(stillSpinning === true, "and no item's line spins once it's stopped: the spec has the reply stopped too");

  // ---- and one it's on without having said so: it works on the items in order, so the first left is the one
  await add(tool("bash", { command: "sleep 9" }));
  await item(3).waitFor({ timeout: 10000 });
  await starts(5000);
  // Its command under way.
  await sleep(1500);
  check(same(await look(3), { state: "queued", shows: "In progress" }), "an item a reply works on without saying so spins too", await look(3));
  await (await button(3, "Revoke")).click();
  const revokedUnsaidAt = Date.now();
  await until(async () => !(await replying()), 9000);
  const tookUnsaid = Date.now() - revokedUnsaidAt;
  check(tookUnsaid < 2500 && !slept(9) && (await look(3))?.state === "revoked" && !(await starts(2500)), "revoking it stops the reply at once too", { took: tookUnsaid, slept: slept(9), look: await look(3) });

  // ---- revoking another item while a reply works on one: the reply goes on with its step
  for (const [n, words] of [[4, "Write the docs"], [5, "Write the tests"]]) {
    await add(words);
    await item(n).waitFor({ timeout: 10000 });
    await starts(5000);
    await settled();
  }
  await add(tools(status(6, "in_progress"), sleepFor(4), status(6, "done")));
  await until(async () => (await look(6))?.state === "in_progress", 10000);
  await (await button(4, "Revoke")).click();
  await sent("[revoke 4]");
  await sleep(800);
  const goingOn = { replying: await replying(), four: await look(4), six: await look(6) };
  check(
    goingOn.replying && same(goingOn.four, { state: "revoked", shows: "Revoked" }) && same(goingOn.six, { state: "in_progress", shows: "In progress" }),
    "revoking an item the reply isn't on: it's revoked at once, and the reply goes on, its item spinning",
    goingOn,
  );
  await settled();
  check(slept(4), "and the reply's step ran to its end: revoking another item didn't stop it");

  // ---- revoking the item a reply's on: it stops at once; items left to do get a reply of their own
  await add(tools(status(7, "in_progress"), sleepFor(8)));
  await until(async () => (await look(7))?.state === "in_progress", 10000);
  await (await button(7, "Revoke")).click();
  const revoked7At = Date.now();
  await until(async () => !(await replying()) || Date.now() - revoked7At > 3000, 9000);
  const tookRevoke = Date.now() - revoked7At;
  const followedRevoke = await starts(4000);
  check(
    tookRevoke < 2500 && !slept(8) && (await look(7))?.state === "revoked" && followedRevoke,
    "revoking the item a reply's on stops it at once; items 5 and 6 are left to do, so a reply starts for them",
    { took: tookRevoke, look: await look(7), followed: followedRevoke },
  );
  await settled();

  // ---- the chat has every action, as sent, in the order sent
  const actions = userTexts().filter((t) => /^\[(?:revoke \d+|keep going)\]$/.test(t));
  check(same(actions, ["[keep going]", "[revoke 1]", "[revoke 2]", "[revoke 3]", "[revoke 4]", "[revoke 7]"]), "the chat has each action once, in the order sent", actions);
  const states = await page.locator(".spec .spec-item").evaluateAll((els) => els.map((el) => `${el.querySelector(".spec-id")?.textContent || "-"}:${el.dataset.state}`));
  // 6's reply took [revoke 4] in, after which the mock does what that asks, so it never said 6 was done.
  check(same(states.slice(1), ["1:revoked", "2:revoked", "3:revoked", "4:revoked", "5:queued", "6:stopped", "7:revoked"]), "and its items' states, read from it", states);

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
