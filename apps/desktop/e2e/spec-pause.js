// Spec mode's pausing, resuming and revoking in the built app, hidden, driven through the mock model
// (--mock-ai): each item's state and what its line shows of it, whether a reply runs, and the chat as
// saved, as the user pauses and resumes items with no reply going and while one works on that item or
// another; a double click on Pause or Resume (which take each other's place) counting once; and what
// follows a reply stopped for an item paused or revoked. Usage: node e2e/spec-pause.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "efficient-worktrees-e2e");
const WORK = path.join(TMP, "spec-pause");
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
    id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Pauses", createdAt: at, updatedAt: at, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Pauses", createdAt: at },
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
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA },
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
  /** Item `n`'s button `name` (Pause, Resume, More), shown as the item's hovered. */
  const button = async (n, name) => {
    await item(n).locator(".spec-line").hover();
    return item(n).getByRole("button", { name });
  };
  const sent = async (text) => until(() => userTexts().at(-1) === text, 5000);

  // ---- an item the agent never says it's on, with no reply going: in line, its line showing nothing
  await add(tool("bash", { command: "true" }));
  await item(1).waitFor({ timeout: 10000 });
  await starts(5000);
  await settled();
  check(same(await look(1), { state: "queued", shows: null }), "an item not done, with no reply going: its line shows no state", await look(1));

  // ---- pausing it with no reply going: paused, and no reply starts just to say so
  await (await button(1, "Pause")).click();
  await sent("[pause 1]");
  const startedForPause = await starts(2500);
  check(
    !startedForPause && same(await look(1), { state: "paused", shows: "Paused" }) && saved().messages.at(-1).text === "[pause 1]",
    "paused with no reply going: it's paused, and no reply starts just to say so",
    { started: startedForPause, look: await look(1), last: saved().messages.at(-1).text },
  );

  // ---- resuming it: a reply starts, and while it runs the item's in the works, not paused
  await (await button(1, "Resume")).click();
  await sent("[resume 1]");
  const startedForResume = await starts(5000);
  const during = await look(1);
  check(startedForResume && same(during, { state: "queued", shows: "Working on it" }), "resumed: a reply starts, and while it runs the item spins, not paused", { started: startedForResume, during });
  await settled();
  check(same(await look(1), { state: "queued", shows: null }), "the reply over: in line, its line showing nothing", await look(1));

  // ---- a double click: Pause and Resume take each other's place, and only the first click counts
  await (await button(1, "Pause")).click();
  await sent("[pause 1]");
  await until(async () => (await look(1))?.state === "paused", 5000);
  const before = userTexts().length;
  const box = await (await button(1, "Resume")).boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // A double click's first click, on Resume; then its second (a click whose count is 2), once Pause has taken Resume's
  // place under the pointer.
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await until(async () => (await item(1).getByRole("button", { name: "Pause" }).count()) === 1, 3000);
  const underPointer = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"), [x, y]);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await sleep(1500);
  const doubled = userTexts().slice(before);
  check(underPointer === "Pause" && same(doubled, ["[resume 1]"]), "a double click on Resume sends [resume 1] once: its second click, on the Pause that took its place, doesn't count", { underPointer, sent: doubled });
  await settled();
  check((await look(1))?.state === "queued", "and it's in line, not paused", await look(1));

  // Item 1 out of the way (revoked with no reply going: none starts), so the next stops leave nothing to do.
  await (await button(1, "More")).click();
  await page.getByRole("menuitem", { name: "Revoke" }).click();
  await sent("[revoke 1]");
  const startedForRevoke = await starts(2500);
  check(!startedForRevoke && same(await look(1), { state: "revoked", shows: "Revoked" }), "revoked with no reply going: no reply starts", { started: startedForRevoke, look: await look(1) });

  // ---- pausing the item a reply's on (it said so): the reply stops then and there; with nothing else to do, none follows
  await add(tools(status(2, "working"), sleepFor(8), status(2, "done")));
  await until(async () => (await look(2))?.state === "working", 10000);
  check(same(await look(2), { state: "working", shows: "Working on it" }), "the item a reply says it's on spins", await look(2));
  await (await button(2, "Pause")).click();
  const pausedAt = Date.now();
  await until(async () => !(await replying()), 8000);
  const tookToStop = Date.now() - pausedAt;
  const followedPause = await starts(2500);
  check(
    tookToStop < 2500 && !slept(8) && same(await look(2), { state: "paused", shows: "Paused" }) && !followedPause,
    "pausing the item a reply's on stops the reply at once, not when its command ends; nothing's left, so no reply follows",
    { tookToStop, slept: slept(8), look: await look(2), followed: followedPause },
  );
  const stillSpinning = await until(async () => (await page.locator(".spec .spec-state.spin").count()) === 0, 3000);
  check(stillSpinning === true, "and no item's line spins once it's stopped: the spec has the reply stopped too");

  // ---- and one it's on without having said so: it works on the items in order, so the first left is the one
  await add(tool("bash", { command: "sleep 9" }));
  await item(3).waitFor({ timeout: 10000 });
  await starts(5000);
  // Its command under way.
  await sleep(1500);
  check(same(await look(3), { state: "queued", shows: "Working on it" }), "an item a reply works on without saying so spins too", await look(3));
  await (await button(3, "Pause")).click();
  const pausedUnsaidAt = Date.now();
  await until(async () => !(await replying()), 9000);
  const tookUnsaid = Date.now() - pausedUnsaidAt;
  check(tookUnsaid < 2500 && !slept(9) && (await look(3))?.state === "paused" && !(await starts(2500)), "pausing it stops the reply at once too", { took: tookUnsaid, slept: slept(9), look: await look(3) });

  // ---- pausing another item while a reply works on one: the reply goes on with its step
  await add("Write the docs");
  await item(4).waitFor({ timeout: 10000 });
  await starts(5000);
  await settled();
  await add(tools(status(5, "working"), sleepFor(4), status(5, "done")));
  await until(async () => (await look(5))?.state === "working", 10000);
  await (await button(4, "Pause")).click();
  await sent("[pause 4]");
  await sleep(800);
  const goingOn = { replying: await replying(), four: await look(4), five: await look(5) };
  check(
    goingOn.replying && same(goingOn.four, { state: "paused", shows: "Paused" }) && same(goingOn.five, { state: "working", shows: "Working on it" }),
    "pausing an item the reply isn't on: it's paused at once, and the reply goes on, its item spinning",
    goingOn,
  );

  // ---- resuming one while a reply runs: back in line at once, in the works as the reply goes
  await (await button(4, "Resume")).click();
  await sent("[resume 4]");
  await until(async () => (await look(4))?.state === "queued", 3000);
  const resumedDuring = { replying: await replying(), four: await look(4) };
  check(resumedDuring.replying && same(resumedDuring.four, { state: "queued", shows: "Working on it" }), "resumed while a reply runs: in line at once, spinning, not paused", resumedDuring);
  await settled();
  check(slept(4), "and the reply's step ran to its end: pausing another item didn't stop it");

  // ---- revoking the item a reply's on: it stops at once; items left to do get a reply of their own
  await add(tools(status(6, "working"), sleepFor(8)));
  await until(async () => (await look(6))?.state === "working", 10000);
  await (await button(6, "More")).click();
  await page.getByRole("menuitem", { name: "Revoke" }).click();
  const revokedAt = Date.now();
  await until(async () => !(await replying()) || Date.now() - revokedAt > 3000, 9000);
  const tookRevoke = Date.now() - revokedAt;
  const followedRevoke = await starts(4000);
  check(
    tookRevoke < 2500 && !slept(8) && (await look(6))?.state === "revoked" && followedRevoke,
    "revoking the item a reply's on stops it at once; item 4's left to do, so a reply starts for it",
    { took: tookRevoke, look: await look(6), followed: followedRevoke },
  );
  await settled();

  // ---- the chat has every action, as sent, in the order sent
  const actions = userTexts().filter((t) => /^\[(pause|resume|revoke) \d+\]$/.test(t));
  check(
    same(actions, ["[pause 1]", "[resume 1]", "[pause 1]", "[resume 1]", "[revoke 1]", "[pause 2]", "[pause 3]", "[pause 4]", "[resume 4]", "[revoke 6]"]),
    "the chat has each action once, in the order sent",
    actions,
  );
  const states = await page.locator(".spec .spec-item").evaluateAll((els) => els.map((el) => `${el.querySelector(".spec-id")?.textContent || "-"}:${el.dataset.state}`));
  check(same(states.slice(1), ["1:revoked", "2:paused", "3:paused", "4:queued", "5:stopped", "6:revoked"]), "and its items' states, read from it", states);

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
