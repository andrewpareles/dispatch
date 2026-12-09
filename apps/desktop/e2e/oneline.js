// Long names stay on one line, cut with an ellipsis: in Settings' sidebar and rows, menus, the
// sidebar and its tooltips. And the new chat's place is what the sidebar selects: its project
// for a chat that will make a worktree, New chat only when there's no row for where it goes.
// Usage: node e2e/oneline.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "oneline");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
// Long enough to be cut short even in Settings' widest column.
const LONG_FOLDER = "a-repository-folder-with-a-name-long-enough-to-need-cutting-short-even-in-the-widest-settings-column";
const REPO = path.join(WORK, LONG_FOLDER);
const BRANCH = "a-very-long-branch-name-for-checking-that-rows-end-in-an-ellipsis";
const WORKTREE = path.join(WORK, "wt-long");
const PROJECT = "dispatch-with-a-really-long-project-name-that-gets-cut";
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env });
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", BRANCH, WORKTREE);
const SHORT = path.join(WORK, "slammys");
fs.mkdirSync(SHORT);
fs.writeFileSync(path.join(SHORT, "README.md"), "# Slammys\n");
git(SHORT, "init", "-qb", "main");
git(SHORT, "add", ".");
git(SHORT, "commit", "-qm", "init");
fs.writeFileSync(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-long", name: PROJECT, path: REPO },
    { id: "p-short", name: "slammys", path: SHORT },
  ]),
);
// A long name, saved as the fake encryptor (--mock-ai) keeps it.
const VAR = "A_VERY_LONG_ENVIRONMENT_VARIABLE_NAME_FOR_THE_DEMO_API_TOKEN_THAT_IS_CUT_SHORT_EVEN_IN_THE_WIDEST_COLUMN";
fs.writeFileSync(path.join(DATA, "env-vars.json"), JSON.stringify({ "p-long": { [VAR]: Buffer.from("secret").toString("base64") } }));
// A chat whose last reply says it waits on the user, so the worktree's line has a tooltip.
const TITLE = "A chat with a title long enough that its line in the tooltip has to be cut short";
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", "dddddddd-0000-4000-8000-000000000004.json"),
  JSON.stringify({
    id: "dddddddd-0000-4000-8000-000000000004",
    projectId: "p-long",
    worktreePath: WORKTREE,
    worktreeLabel: BRANCH,
    title: TITLE,
    createdAt: at,
    updatedAt: at,
    readAt: at + 1000,
    messages: [
      { id: "m1", role: "user", text: "Plan it", createdAt: at },
      {
        id: "m2",
        role: "assistant",
        text: "",
        createdAt: at + 500,
        parts: [{ type: "tool-ask_user_text", toolCallId: "call-1", state: "output-available", input: { awaiting: "Review the plan" }, output: { shown: true } }],
      },
    ],
  }),
);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const got = await fn();
      if (got) return got;
    }
    return fn();
  };
  /** How an element lays out its text: on one line, cut with an ellipsis? */
  const line = (locator) =>
    locator.evaluate((el) => {
      const style = getComputedStyle(el);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.45;
      return {
        text: el.textContent,
        oneLine: el.getBoundingClientRect().height <= lineHeight + 1,
        cut: el.scrollWidth > el.clientWidth,
        ellipsis: style.textOverflow === "ellipsis" && style.whiteSpace === "nowrap" && style.overflowX === "hidden",
      };
    });
  const selectedRows = () => page.locator(".sidebar .row.selected .label").allInnerTexts();

  // ---- the new chat's place is what's selected: here, a new worktree in the first project
  await until(async () => (await selectedRows()).length > 0);
  check(JSON.stringify(await selectedRows()) === JSON.stringify([PROJECT]), "a new chat that will make a worktree selects its project, not New chat", await selectedRows());
  await shot("light-new-chat-project");
  const projectRow = page.locator(".tree .row", { has: page.locator(`.label.heading:text-is("${PROJECT}")`) });
  const projectLabel = await line(projectRow.locator(".label"));
  check(projectLabel.oneLine && projectLabel.cut && projectLabel.ellipsis, "a long project name is one line in the sidebar, cut with an ellipsis", projectLabel);
  // A task's row is named for its chat.
  const taskLabel = await line(page.locator(".row.depth-1 .label", { hasText: TITLE.slice(0, 20) }));
  check(taskLabel.oneLine && taskLabel.cut && taskLabel.ellipsis, "so is a long task name, its chat's", taskLabel);

  // In no project, with no Chats row for it, New chat is what's selected.
  await page.click('.composer button[aria-label="Project"]');
  await page.locator(".select-menu").waitFor();
  const item = await line(page.locator(".select-menu .menu-item .label", { hasText: PROJECT }));
  const itemHeight = await page.locator(".select-menu .menu-item", { hasText: PROJECT }).evaluate((el) => el.getBoundingClientRect().height);
  const menuWidth = await page.locator(".select-menu").evaluate((el) => el.getBoundingClientRect().width);
  check(item.cut && item.ellipsis && itemHeight === 28 && menuWidth <= 360, "in the project picker, a long name is one line with an ellipsis, in a menu no wider than 360px", { item, itemHeight, menuWidth });
  await shot("light-picker");
  await page.locator(".select-menu .menu-item", { hasText: "Don’t work in a project" }).click();
  await until(async () => JSON.stringify(await selectedRows()) === '["New chat"]');
  check(JSON.stringify(await selectedRows()) === '["New chat"]', "a new chat in no project, with no Chats row, selects New chat", await selectedRows());

  // A worktree's first chat: its row; New chat from there, the project's Kanban: the project's; a new chat in the worktree
  // (picked in the Kanban's box) keeps the worktree's.
  await page.locator(".row.depth-1 .row-main", { hasText: TITLE.slice(0, 20) }).click();
  await page.locator(`.tree .row.selected[data-title^="${TITLE.slice(0, 20)}"]`).waitFor();
  check(JSON.stringify(await selectedRows()) === JSON.stringify([TITLE]), "a worktree's first chat selects the worktree's row", await selectedRows());
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.locator(".kanban").waitFor();
  check(JSON.stringify(await selectedRows()) === JSON.stringify([PROJECT]), "New chat from there, the project's Kanban, selects the project", await selectedRows());
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: BRANCH, exact: true }).click();
  await page.locator(".new-chat:not(.docked)").waitFor();
  check(JSON.stringify(await selectedRows()) === JSON.stringify([TITLE]), "and a new chat in that worktree keeps it selected", await selectedRows());

  // ---- the worktree's orange dot: its tooltip's lines stay one line each
  const waiting = page.locator(".row.depth-1 .row-main .activity.waiting").first();
  await waiting.hover();
  await page.locator(".tooltip .tip-list").waitFor();
  const tipLine = await line(page.locator(".tooltip .tip-list > *").first());
  const tipWidth = await page.locator(".tooltip .tip-list").evaluate((el) => el.getBoundingClientRect().width);
  check(tipLine.oneLine && tipLine.cut && tipLine.ellipsis && tipWidth <= 320, "a waiting chat's long title is one line in the tooltip, cut with an ellipsis", { tipLine, tipWidth });
  await page.mouse.move(700, 700);

  // ---- a row's right-click menu: one line per entry
  await page.locator(".row.depth-1 .row-main", { hasText: TITLE.slice(0, 20) }).click({ button: "right" });
  await page.locator(".menu .menu-item").first().waitFor();
  const entries = await page.locator(".menu .menu-item").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  const entryLabel = await line(page.locator(".menu .menu-item .label").first());
  check(entries.every((h) => h === 28) && entryLabel.ellipsis, "a right-click menu's entries are each one line, ending in an ellipsis if they're long", { entries, entryLabel });
  await page.keyboard.press("Escape");

  // ---- Settings: projects in its sidebar, and a project's rows
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").waitFor();
  const nav = page.locator(".settings-nav-item", { hasText: PROJECT.slice(0, 20) });
  const navHeight = await nav.evaluate((el) => el.getBoundingClientRect().height);
  const navLabel = await line(nav.locator(".label"));
  check(navHeight === 28 && navLabel.oneLine && navLabel.cut && navLabel.ellipsis, "in Settings' sidebar, a long project name is one line, cut with an ellipsis", { navHeight, navLabel });
  const short = await line(page.locator(".settings-nav-item", { hasText: "slammys" }).locator(".label"));
  check(!short.cut, "a short one isn't cut", short);
  const sections = await page.locator(".settings-nav-item .label").evaluateAll((els) => els.slice(0, 5).map((el) => el.scrollWidth > el.clientWidth));
  check(sections.every((cut) => !cut), "nor are the sections' names", sections);
  await nav.click();
  const active = page.locator('.settings-section[data-state="active"]');
  await active.locator(".project-folder-setting").waitFor();
  const folder = await line(active.locator(".folder-name"));
  check(folder.oneLine && folder.cut && folder.ellipsis, "a long folder name is one line, cut with an ellipsis", folder);
  check((await active.locator(".folder-path").evaluate((el) => el.getBoundingClientRect().width)) >= 0, "with its path after it, in what room's left");
  const variable = await line(active.locator(".env-var-name"));
  check(variable.oneLine && variable.cut && variable.ellipsis, "a long environment variable's name is one line, cut with an ellipsis", variable);
  const labels = await active.locator(".setting-label").evaluateAll((els) => els.map((el) => ({ text: el.textContent, cut: el.scrollWidth > el.clientWidth })));
  check(labels.length === 3 && labels.every((l) => !l.cut) && labels.some((l) => l.text === "Env variables"), "the rows' labels fit, Env variables included", labels);
  await shot("light-settings");
  await page.evaluate(() => window.api.setTheme("dark"));
  await shot("dark-settings");
  await page.evaluate(() => window.api.setTheme("light"));

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
