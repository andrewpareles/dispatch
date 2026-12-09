// What's typed on a new chat's page stays, for each worktree: another worktree's page has what's typed there, and coming
// back has it again (after a chat was shown, and after a reload, as after a restart); the page's own Worktree picker takes
// it along, not leaving it where it was (to the project's Kanban, for a new worktree); sending it clears it. Replies come
// from the mock model (--mock-ai).
// Usage: node e2e/new-chat-drafts.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "new-chat-drafts");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo-repo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
for (const branch of ["alpha", "beta"]) git(REPO, "worktree", "add", "-q", "-b", branch, path.join(WORK, branch));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");

  const box = page.locator(".new-chat .composer textarea");
  const typed = () => box.inputValue();
  const project = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("demo")') });
  /** The new chat page shows for `label`'s place (a worktree, or "New worktree"), as its Worktree picker says. */
  const showing = (label) =>
    page.waitForFunction((label) => document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === label, label, { timeout: 10000 });
  /** A worktree's new chat page, from its row in the sidebar (it has no chat yet). */
  const openWorktree = async (label) => {
    await page.locator(".tree .row.depth-1 .row-main", { has: page.locator(`.label:text-is("${label}")`) }).click();
    await showing(label);
  };
  /** The project's new chat page for a new worktree, its Kanban, from its row's New worktree. */
  const openNewWorktree = async () => {
    await project.hover();
    await project.locator(".row-main").click();
    await showing("New worktree");
  };
  /** Sends what's typed; once its chat shows, in the sidebar, with its reply in. */
  const send = async (text) => {
    await box.press("Enter");
    await page.waitForFunction((t) => document.querySelector(".tree .row.selected")?.dataset.title === t, text, { timeout: 20000 });
    await page.waitForSelector('.composer button[aria-label="Send"]', { timeout: 20000 });
  };

  // ---- each worktree's page has what's typed there
  await openWorktree("alpha");
  check((await typed()) === "", "a worktree's new chat starts empty", await typed());
  await box.fill("alpha's task");
  await openWorktree("beta");
  check((await typed()) === "", "another worktree's doesn't have what was typed in the first", await typed());
  await box.fill("beta's task");
  await openWorktree("alpha");
  check((await typed()) === "alpha's task", "back in the first, what was typed there is there again", await typed());
  await openWorktree("beta");
  check((await typed()) === "beta's task", "and in the other, its own", await typed());

  // ---- after a reload, as after a restart
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await openWorktree("alpha");
  check((await typed()) === "alpha's task", "after a reload, it's still there", await typed());
  await openWorktree("beta");
  check((await typed()) === "beta's task", "in each worktree", await typed());

  // ---- sent: the chat shows; the first's is still there after it; the page is empty where it was sent from
  await send("beta's task");
  await openWorktree("alpha");
  check((await typed()) === "alpha's task", "with a chat shown in between, it's still there", await typed());
  // Its row, named for its chat now.
  await page.locator(".tree .row.depth-1 .row-main", { has: page.locator(`.label:text-is("beta's task")`) }).click();
  await page.waitForFunction(() => document.querySelector(".tree .row.selected")?.dataset.title === "beta's task");
  // New chat opens the project's Kanban; the worktree's new chat is its Worktree picker away.
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  await page.click('.new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "beta", exact: true }).click();
  await showing("beta");
  check((await typed()) === "", "sent, it's gone from its worktree's new chat", await typed());

  // ---- the page's Worktree picker takes what's typed with it, not leaving it where it was
  await openWorktree("alpha");
  await page.click('.new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "New worktree", exact: true }).click();
  await showing("New worktree");
  check((await typed()) === "alpha's task", "a place picked on the page has what's typed", await typed());
  await openWorktree("alpha");
  check((await typed()) === "", "and the worktree it was typed in doesn't any more", await typed());
  await openNewWorktree();
  check((await typed()) === "alpha's task", "the place picked keeps it", await typed());
  await send("alpha's task");
  await openNewWorktree();
  check((await typed()) === "", "sent from there, a new worktree's page is empty again", await typed());

  const saved = await page.evaluate(() => localStorage.getItem("new-chat-drafts"));
  check(saved === "{}", "nothing's kept once everything typed is sent", saved);
  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
