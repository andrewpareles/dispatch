// The board's task box, filters, order and priorities (docs/design.md, The Kanban): rows not dragged yet newest first in each
// group, a row's priority changed from its icon (kept, not moving it: dragging orders rows); the title bar's filters (who
// sees a task, who made it); the task box opened out by ⇧↩ to a title (its first line's, unless typed), what it makes (Run
// mode at first; Backlog, Recurring: a task made now and again every hour, day or week, listed in the project's settings,
// removed there), a priority, who sees it and You.
// Usage: node e2e/task-box.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "task-box");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "old");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// On GitHub: its tasks shared with the team, Just me on its board.
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "old", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 3_600_000;
const chat = (n, title, extra) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  projectId: "p-demo",
  worktreePath: null,
  worktreeLabel: "",
  title,
  createdAt: at + n,
  updatedAt: at + n,
  readAt: at + n,
  mode: "spec",
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }],
  ...extra,
});
for (const t of [
  chat(1, "Old shared task", { worktreePath: TASK, worktreeLabel: "old", creator: { id: "u1", name: "Ann Lee" }, messages: [{ id: "m-1", role: "user", text: "[text 1] Old", createdAt: at }, { id: "r-1", role: "assistant", text: "Done.", createdAt: at }] }),
  chat(2, "Private chore", { unassigned: true, visibility: "private", creator: { id: "u2", name: "Bo Park" } }),
  chat(3, "Low thing", { unassigned: true, priority: "low", creator: { id: "u1", name: "Ann Lee" } }),
])
  fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
const saved = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const titled = (title) => saved().find((t) => t.title === title);
const recurring = () => (fs.existsSync(path.join(DATA, "recurring.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "recurring.json"), "utf8")) : []);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(100);
    }
    return got;
  };
  const box = ".kanban .composer textarea";
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const shown = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const inGroup = (group) => page.locator(`.kanban-group[data-group="${group}"] .task-row`).evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const menu = () => page.locator(".menu .menu-item .label").allInnerTexts();
  const pick = async (pill, option) => {
    await page.locator(`.kanban .pill[aria-label="${pill}"]`).click();
    await page.locator(".select-menu .menu-item", { hasText: option }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  };

  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await row("Low thing").waitFor({ timeout: 15000 });

  // ---- rows not dragged yet newest first in their group; one saved with a priority keeps it
  const loaded = (await page.evaluate(() => window.api.getState())).threads.find((t) => t.title === "Low thing");
  check(
    same(await inGroup("backlog"), ["Low thing", "Private chore"]) && loaded?.priority === "low",
    "in Backlog, not dragged yet: newest first; the one saved with a priority (Low) keeps it",
    { order: await inGroup("backlog"), priority: loaded?.priority },
  );

  // ---- the filters: who sees a task (the team's, or just yours), who made it
  const all = await shown();
  await page.locator('.board-filters .segmented button[aria-label="Only you"]').click();
  check(same(await shown(), ["Private chore"]), "Only you: the task made in Just me alone", await shown());
  await page.locator('.board-filters .segmented button[aria-label="Shared with team"]').click();
  check(!(await shown()).includes("Private chore") && (await shown()).length === all.length - 1, "Only shared: every task but it", await shown());
  await page.locator('.board-filters .segmented button[aria-label="Shared with team"]').click();
  check(same(await shown(), all), "clicked again, off: every task", await shown());
  const faces = await page.locator(".board-filters .facepile .avatar").allInnerTexts();
  // Everyone's E on --added (green), resolved as a color is.
  const green = await page.evaluate(() => {
    const e = document.querySelector(".board-filters .facepile .avatar.everyone");
    const probe = document.createElement("span");
    probe.style.color = "var(--added)";
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return { bg: e && getComputedStyle(e).backgroundColor, want };
  });
  await page.locator(".board-filters .facepile").click();
  const people = await menu();
  const everyoneInMenu = await page.locator(".menu .menu-item", { hasText: "Everyone" }).locator(".avatar.everyone").count();
  check(
    same(faces, ["E"]) && green.bg === green.want && same(people, ["Everyone", "Ann Lee", "Bo Park"]) && everyoneInMenu === 1,
    "who made them, none picked: Everyone's E alone, on green (no one's face); clicked, Everyone (its E) and each of them",
    { faces, green, people, everyoneInMenu },
  );
  await page.locator(".menu .menu-item", { hasText: "Bo Park" }).click();
  const picked = await page.locator(".board-filters .facepile .avatar").allInnerTexts();
  check(same(await shown(), ["Private chore"]) && picked[0] === "BP" && !picked.includes("E"), "Bo Park picked: only theirs; their face first, no E", { shown: await shown(), picked });
  await page.locator(".board-filters .facepile").click();
  await page.locator(".menu .menu-item", { hasText: "Everyone" }).click();
  check(same(await shown(), all), "Everyone: all again", await shown());

  // ---- a row's priority, from its icon: saved, the row where it was (dragging orders rows, not priority)
  await row("Private chore").hover();
  await row("Private chore").locator(".task-priority button").click();
  const priorities = await menu();
  await page.locator(".menu .menu-item", { hasText: "Urgent" }).click();
  const urgent = await until(() => titled("Private chore")?.priority === "urgent");
  check(
    same(priorities, ["No priority", "Urgent", "High", "Medium", "Low"]) && !!urgent && same(await inGroup("backlog"), ["Low thing", "Private chore"]),
    "its priority icon, clicked: No priority to Low; Urgent saved, the row where it was",
    { priorities, saved: titled("Private chore")?.priority, order: await inGroup("backlog") },
  );
  await row("Low thing").click({ button: "right" });
  check((await menu())[0] === "Priority", "its right-click menu starts with Priority", await menu());
  await page.keyboard.press("Escape");

  // ---- ⇧↩ opens the box out: a title (its first line's, till one's typed), a priority and You; Backlog under it adds it
  await page.fill(box, "Write the release notes");
  await page.press(box, "Shift+Enter");
  await page.keyboard.type("Keep them short.");
  const title = page.locator(".kanban .composer-title");
  await title.waitFor({ timeout: 3000 });
  const opened = { placeholder: await title.getAttribute("placeholder"), props: await page.locator(".kanban .composer-props .pill .pill-label").allInnerTexts() };
  check(opened.placeholder === "Task name, generated if blank" && same(opened.props.map((t) => t.trim()), ["Priority", "You", "Run mode"]), "⇧↩ opens the box out: a title (generated if left blank, as it says); Priority, You, and what it makes (Run mode) right by Send", opened);
  await title.fill("Release notes");
  await pick("Priority", "High");
  const kinds = await (async () => {
    await page.locator('.kanban .pill[aria-label="Makes"]').click();
    const got = await page.locator(".select-menu .menu-item .label").allInnerTexts();
    await page.keyboard.press("Escape");
    return got;
  })();
  check(same(kinds, ["Run mode", "Backlog", "PR reviewer", "Recurring"]), "in it, what it makes: Run mode, Backlog, PR reviewer, Recurring", kinds);
  await pick("Makes", "Backlog");
  await page.press(box, "Enter");
  const added = await until(() => titled("Release notes"));
  check(
    !!added && added.unassigned === true && added.priority === "high" && added.messages[0].text.endsWith("Write the release notes\nKeep them short."),
    "Enter, on Backlog: the task added, not started, its title and priority as picked, its words as typed",
    added && { unassigned: added.unassigned, priority: added.priority, text: added.messages[0].text },
  );
  check(
    (await until(async () => (await title.count()) === 0)) && (await page.inputValue(box)) === "" && (await page.locator('.kanban .pill[aria-label="Makes"]').count()) === 0,
    "sent, the box is one line again, empty; nothing under it says what it makes (Run mode, till it's opened out)",
  );

  // ---- Recurring: opened out, how often; made now, listed in the project's settings, removed there
  await page.locator(".kanban .composer-more").click();
  await pick("Makes", "Recurring");
  await pick("How often", "Every week");
  await page.fill(box, "Update dependencies");
  await page.press(box, "Enter");
  const listed = await until(() => recurring().length === 1 && recurring()[0]);
  const made = await until(() => titled("Update dependencies"), 15000);
  check(!!listed && listed.title === "Update dependencies" && listed.every === "week" && listed.nextAt > Date.now() + 6 * 86_400_000, "Recurring, every week: kept, next made in a week", listed);
  check(!!made && made.projectId === "p-demo" && !made.unassigned, "and made now, as a task started", made && { projectId: made.projectId, unassigned: made.unassigned });
  const item = page.locator('.project-settings-modal [data-setting="Recurring"] li');
  await item.waitFor({ timeout: 5000 });
  check((await item.innerText()).replace(/\s+/g, " ").trim() === "Update dependencies every week", "the project's settings open, listing it", await item.innerText());
  await item.locator('button[aria-label="Remove Update dependencies"]').click();
  check(!!(await until(() => recurring().length === 0)), "× removes it", recurring());
  await page.keyboard.press("Escape");
  await page.locator(".project-settings-modal").waitFor({ state: "detached" });

  // ---- On the board, recurring tasks a section of their own (Recurring), after Backlog: each, how often, and the task it
  // made going on right under it (not in another group); one whose recurring task's gone is among the others again. Its
  // menu: Remove, as its × does.
  await page.locator(".kanban .composer-more").click();
  await pick("Makes", "Recurring");
  await pick("How often", "Every day");
  await page.fill(box, "Check the logs");
  await page.press(box, "Enter");
  const daily = await until(() => recurring().length === 1 && recurring()[0]);
  const run = await until(() => titled("Check the logs"), 15000);
  await page.locator(".project-settings-modal").waitFor({ timeout: 5000 });
  await page.keyboard.press("Escape");
  await page.locator(".project-settings-modal").waitFor({ state: "detached" });
  const sectionOf = () =>
    page.evaluate(() => {
      const group = document.querySelector('.kanban-group[data-group="recurring"]');
      const groups = [...document.querySelectorAll(".kanban-group")].map((g) => g.dataset.group);
      return {
        after: groups.indexOf("recurring") === groups.indexOf("backlog") + 1,
        heading: group?.querySelector(".kanban-heading .label")?.textContent ?? null,
        rows: [...(group?.querySelectorAll(".task-row") ?? [])].map((r) => `${r.classList.contains("sub") ? "└ " : ""}${r.dataset.title}${r.querySelector(".task-title > .tag") ? ` · ${r.querySelector(".task-title > .tag").textContent}` : ""}`),
        elsewhere: [...document.querySelectorAll('.kanban-group:not([data-group="recurring"]) .task-row')].map((r) => r.dataset.title),
      };
    });
  const section = await until(async () => {
    const got = await sectionOf();
    return got.rows.length === 2 && got;
  }, 5000);
  check(
    !!section && section.after && section.heading === "Recurring" && same(section.rows, ["Check the logs · Every day", "└ Check the logs"]) && !section.elsewhere.includes("Check the logs") && section.elsewhere.includes("Update dependencies") && run?.recurringId === daily?.id,
    "on the board, Recurring after Backlog: it, every day, the task it made right under it, in no other group; the one whose recurring task's gone among the others again",
    { section, recurringId: run?.recurringId, id: daily?.id },
  );
  await page.locator('.kanban-group[data-group="recurring"] .task-row:not(.sub)').click({ button: "right" });
  const its = await menu();
  await page.locator(".menu .menu-item", { hasText: "Remove" }).click();
  const removed = await until(() => recurring().length === 0, 5000);
  const gone = await until(async () => (await page.locator('.kanban-group[data-group="recurring"]').count()) === 0 && (await sectionOf()).elsewhere.includes("Check the logs"), 5000);
  check(same(its, ["Remove"]) && !!removed && !!gone, "its menu, Remove: no longer made; Recurring gone, the task it made among the others", { its, left: recurring() });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
