// The Kanban (docs/design.md, The Kanban): a project's home, its tasks in groups and the new chat's input box kept at the
// bottom, no tabs and no column beside it. Enter starts a task and opens it; ⌘Enter adds it to Unassigned, whose rows have
// Start. The eye by Send says whether a task's shared, new ones starting as the project's last (at first, shared). A task
// (docs/design.md, A task): Back, then Spec Manager, its agents' tabs (each a branch of its own; + adds one, × deletes
// it after asking), and Tests last. New project sits over Settings at the sidebar's bottom.
// Usage: node e2e/kanban.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "kanban");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home"); // new worktrees go in its .void/worktrees
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "task", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 30 * 60_000;
const T = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  projectId: "p-demo",
  worktreePath: TASK,
  worktreeLabel: "task",
  title: "Plan the work",
  createdAt: at,
  updatedAt: at,
  readAt: at,
  model: "claude-sonnet-5-5",
  mode: "spec",
  messages: [{ id: "m-1", role: "user", text: "[text 1] Plan the work", createdAt: at }, { id: "r-1", role: "assistant", text: "Planned.", createdAt: at }],
};
fs.writeFileSync(path.join(DATA, "threads", `${T.id}.json`), JSON.stringify(T));
const threadFiles = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json"));
const savedThreads = () => threadFiles().map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const savedTitled = (title) => savedThreads().find((t) => t.title === title);
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));
const readProjects = () => JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8"));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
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
  const groupOf = (title) => row(title).evaluate((el) => el.closest(".kanban-group")?.getAttribute("data-group")).catch(() => null);
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText().catch(() => null);
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  // ---- the Kanban, the project's home: its bar's title, no tabs, no column, the box at the bottom with the eye open
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  const home = await page.evaluate(() => {
    const kanban = document.querySelector(".kanban");
    const composer = kanban?.querySelector(".composer")?.getBoundingClientRect();
    return {
      title: kanban?.querySelector(".bar-title")?.textContent,
      tabs: document.querySelectorAll(".main-tab").length,
      toggles: document.querySelectorAll(".panel-toggles").length,
      boxAtBottom: !!composer && window.innerHeight - composer.bottom < 80,
      eye: kanban?.querySelector(".composer-eye")?.getAttribute("aria-label"),
    };
  });
  check(home.title === "Project demo" && home.tabs === 0 && home.toggles === 0 && home.boxAtBottom && home.eye === "Shared with your org", "the Kanban: Project and the project's name, no tabs or column, the box at the bottom, the eye open", home);
  check((await groupOf("Plan the work")) === "ready", "the task already there is Ready", await groupOf("Plan the work"));
  const bottom = await page.locator(".sidebar .row-main .label").allInnerTexts();
  check(bottom.at(-2) === "New project" && bottom.at(-1) === "Settings", "New project sits over Settings at the sidebar's bottom", bottom.slice(-3));
  await shot("kanban");

  // ---- ⌘Enter: to Unassigned, shared as the eye says, the Kanban still shown; who made it and where, kept on it
  await page.fill(box, "Write the docs");
  await page.press(box, `${mod}+Enter`);
  const docs = await until(() => savedTitled("Write the docs"));
  await row("Write the docs").waitFor({ timeout: 5000 }).catch(() => {});
  check(
    !!docs && docs.unassigned === true && docs.worktreePath === null && docs.visibility === "shared" && docs.creator?.name === "someone" && typeof docs.deviceId === "string" && docs.mode === "spec",
    "⌘Enter adds it, not started: no worktree, shared, its creator and computer on it",
    docs && { unassigned: docs.unassigned, worktreePath: docs.worktreePath, visibility: docs.visibility, creator: docs.creator, deviceId: docs.deviceId, mode: docs.mode },
  );
  check((await groupOf("Write the docs")) === "unassigned" && (await page.locator(".kanban").count()) === 1 && (await page.inputValue(box)) === "", "it's under Unassigned, the Kanban still shown, the box empty", await groupOf("Write the docs"));
  check((await row("Write the docs").locator('button[aria-label="Start"]').count()) === 1, "its row has Start");
  check(!(await page.evaluate(() => window.api.getState())).replying.includes(docs?.id), "and nothing's working on it yet");

  // ---- the eye, crossed: the next task's kept on this Mac, and the project remembers it
  /** The Kanban's rows: what's at each one's very left, where its title starts, its size. */
  const taskRows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".kanban .task-row")].map((r) => {
        const b = r.getBoundingClientRect();
        return { title: r.dataset.title, first: r.firstElementChild?.className, label: r.querySelector(".label").getBoundingClientRect().left, h: b.height, w: b.width };
      }),
    );
  await page.locator(".kanban .composer-eye").click();
  check((await page.locator(".kanban .composer-eye").getAttribute("aria-label")) === "Only on this Mac", "clicked, the eye's crossed: Only on this Mac");
  await page.fill(box, "Private chore");
  await page.press(box, `${mod}+Enter`);
  const chore = await until(() => savedTitled("Private chore"));
  check(chore?.visibility === "private", "so the next task's kept on this Mac", chore?.visibility);
  await row("Private chore").waitFor({ timeout: 5000 }).catch(() => {});
  check((await row("Private chore").locator(".task-private").count()) === 1 && (await row("Write the docs").locator(".task-private").count()) === 0, "its row shows the crossed eye; the shared one's doesn't");
  // (The task already there, from before tasks were shared, is kept on this Mac too.)
  const kept = await taskRows();
  const mine = ["Plan the work", "Private chore"];
  check(
    kept.every((r) => r.first === (mine.includes(r.title) ? "task-private" : "task-private-slot")) && kept.some((r) => !mine.includes(r.title)) && kept.every((r) => Math.abs(r.label - kept[0].label) < 0.01),
    "the crossed eye at its row's very left, before its state; the shared rows leave its space, their titles in line",
    kept,
  );
  const inputBox = await page.locator(".kanban .new-chat-box").evaluate((el) => el.getBoundingClientRect().width);
  check(
    kept.every((r) => r.h === 28 && r.w === inputBox) && inputBox === 480 && (await page.locator(".kanban :is(.task-pr, .task-age)").count()) === 0,
    "each row 28 tall, in a column 480 wide (at most), as wide as the input box under it, with no pull request's number or age",
    {
      rows: kept.map(({ title, h, w }) => ({ title, h, w })),
      inputBox,
      scroll: await page.locator(".kanban-scroll").evaluate((el) => ({ width: el.getBoundingClientRect().width, padding: [getComputedStyle(el).paddingLeft, getComputedStyle(el).paddingRight] })),
    },
  );
  check((await page.evaluate(() => localStorage.getItem("task-visibility:p-demo"))) === "private", "the project remembers the crossed eye");
  await page.locator(".kanban .composer-eye").click();

  // ---- Start: its worktree's made and its agent starts; it leaves Unassigned
  await row("Write the docs").locator('button[aria-label="Start"]').click();
  const started = await until(() => {
    const t = savedTitled("Write the docs");
    return t && !t.unassigned && t.worktreePath ? t : null;
  }, 10000);
  check(!!started && fs.existsSync(started.worktreePath), "Start makes its worktree", started?.worktreePath);
  const moved = await until(async () => ((await groupOf("Write the docs")) !== "unassigned" ? groupOf("Write the docs") : null), 10000);
  check(moved === "working" || moved === "ready" || moved === "needs_you", "and it leaves Unassigned", moved);
  await until(async () => savedTitled("Write the docs")?.messages.some((m) => m.role === "assistant"), 20000);
  check(!!savedTitled("Write the docs")?.messages.some((m) => m.role === "assistant"), "its agent replies to its spec");

  // ---- Enter: a task started and opened, as a task: Back, Spec Manager, +, Tests
  await page.fill(box, "Add a footer");
  await page.press(box, "Enter");
  await page.locator(".bar-back").waitFor({ timeout: 10000 });
  const footer = await until(() => savedTitled("Add a footer"));
  // Its page shows at once, quiet; then the task itself, with its +, once it's made.
  await page.locator('.main-header button[aria-label="New agent"]').waitFor({ timeout: 10000 });
  check(!!footer?.worktreePath && !footer.unassigned && footer.visibility === "shared", "Enter starts it in a worktree of its own, shared", footer && { worktreePath: footer.worktreePath, visibility: footer.visibility });
  check(
    JSON.stringify(await tabs()) === JSON.stringify(["Spec Manager", "Tests"]) && (await shownTab()) === "Spec Manager" && (await page.locator('button[aria-label="New agent"]').count()) === 1,
    "and opens it: Back, Spec Manager (shown), +, Tests",
    { tabs: await tabs(), shown: await shownTab() },
  );
  check((await page.locator(".thread-composer .composer-eye").getAttribute("aria-label")) === "Shared with your org", "its box has the eye, open");
  await shot("task");

  // ---- the column beside it: the task's own, closed with no tabs to start; opened, a new tab's there to choose in
  const side = () =>
    page.evaluate(() => ({
      shown: !!document.querySelector('[data-pane="side"]'),
      tabs: document.querySelectorAll('[data-pane="side"] .side-tab').length,
      pressed: document.querySelector('button[aria-label="Side panel"]')?.getAttribute("aria-pressed"),
    }));
  check(JSON.stringify(await side()) === JSON.stringify({ shown: false, tabs: 0, pressed: "false" }), "its column starts closed, with no tabs", await side());
  await page.locator('button[aria-label="Side panel"]').click();
  await until(async () => (await side()).shown);
  check(JSON.stringify(await side()) === JSON.stringify({ shown: true, tabs: 1, pressed: "true" }), "opened, it shows a new tab to choose in", await side());

  // ---- Back: the Kanban again
  await page.locator(".bar-back").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban").count()) === 1 && (await page.locator(".main-header").count()) === 0, "Back goes to the Kanban");

  // ---- a task's agents: + makes a branch of its own, its tab shown; × deletes it, asking first
  await row("Plan the work").click();
  await page.locator(".bar-back").waitFor();
  check(!(await side()).shown, "another task's column is its own: closed, though the last one's is open", await side());
  await page.locator('button[aria-label="New agent"]').click();
  const choices = await page.locator(".menu .menu-item").allInnerTexts();
  check(JSON.stringify(choices) === JSON.stringify(["New worktree", "Work here"]), "+ asks where the agent works: New worktree, or Work here", choices);
  await page.locator(".menu .menu-item", { hasText: "New worktree" }).click();
  // Its tab's there at once, shown, while its worktree's made.
  check((await tabs()).includes("Agent 1") && (await shownTab()) === "Agent 1", "New worktree: its tab, Agent 1, shows at once", { tabs: await tabs(), shown: await shownTab() });
  const agent = await until(() => savedThreads().find((t) => t.title === "Agent 1"), 10000);
  check(!!agent && agent.worktreePath !== TASK && layout().branches[agent.worktreePath] === TASK && agent.mode === "spec", "+ makes an agent on a branch of its own, off the task's", agent && { worktreePath: agent.worktreePath, branches: layout().branches });
  await until(async () => (await shownTab()) === "Agent 1");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Spec Manager", "Agent 1", "Tests"]) && (await shownTab()) === "Agent 1", "its tab, Agent 1, shows, between Spec Manager and Tests", { tabs: await tabs(), shown: await shownTab() });
  await page.locator(".main-tab", { hasText: "Spec Manager" }).click();
  await until(async () => (await shownTab()) === "Spec Manager");
  check((await shownTab()) === "Spec Manager", "Spec Manager shows the task's chat again");
  // Opened over the Spec Manager, the column's open over the task's agents too: it's the task's.
  await page.locator('button[aria-label="Side panel"]').click();
  await until(async () => (await side()).shown);
  await page.locator(".main-tab", { hasText: "Agent 1" }).click();
  await until(async () => (await shownTab()) === "Agent 1");
  check((await side()).shown, "opened over the Spec Manager, the column stays open over the task's agent", await side());
  await page.locator('.main-header button[aria-label="Close Agent 1"]').click();
  await page.locator(".alert").waitFor();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  const gone = await until(() => !fs.existsSync(agent.worktreePath) && !savedThreads().some((t) => t.id === agent.id), 10000);
  check(gone && !layout().branches[agent.worktreePath], "× deletes its branch and its chat, once asked", { exists: fs.existsSync(agent.worktreePath) });
  await until(async () => (await shownTab()) === "Spec Manager");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Spec Manager", "Tests"]) && (await shownTab()) === "Spec Manager", "and the task's Spec Manager shows", { tabs: await tabs(), shown: await shownTab() });

  // ---- Work here: an agent in the task's own worktree, at once; its × deletes its chat, asking first
  await page.locator('button[aria-label="New agent"]').click();
  await page.locator(".menu .menu-item", { hasText: "Work here" }).click();
  const here = await until(() => savedThreads().find((t) => t.title === "Agent 1" && t.worktreePath === TASK), 10000);
  await until(async () => (await shownTab()) === "Agent 1");
  check(!!here && (await shownTab()) === "Agent 1" && Object.keys(layout().branches).length === 0, "Work here makes Agent 1 in the task's worktree, no branch, its tab shown", here && { worktreePath: here.worktreePath, tabs: await tabs() });
  check((await page.locator(`.sidebar .row[data-chat="${here?.id}"] .lucide-bot`).count()) === 1, "the sidebar lists it under its task, a row with its robot");
  await page.locator('.main-header button[aria-label="Close Agent 1"]').click();
  await page.locator(".alert").waitFor();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  await until(() => !savedThreads().some((t) => t.id === here?.id), 10000);
  await until(async () => (await shownTab()) === "Spec Manager");
  check(!savedThreads().some((t) => t.id === here?.id) && fs.existsSync(TASK), "its × deletes its chat, once asked, and leaves the task's worktree", { exists: fs.existsSync(TASK) });

  // ---- the chat's tab: one, Spec Manager whichever its mode; right-clicked, the other mode, which it shows
  const chatView = () => page.locator('.main-header .main-tab:is([data-view="chat"], [data-view="spec"])').getAttribute("data-view");
  await page.locator(".main-tab", { hasText: "Spec Manager" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Chat mode" }).click();
  await until(async () => (await chatView()) === "chat");
  check(
    JSON.stringify(await tabs()) === JSON.stringify(["Spec Manager", "Tests"]) && (await chatView()) === "chat" && (await page.locator(".messages:not([hidden]) .spec").count()) === 0,
    "right-clicked, Chat mode: its one tab shows the conversation, its name still Spec Manager",
    { tabs: await tabs(), view: await chatView() },
  );
  await page.locator(".main-tab", { hasText: "Spec Manager" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Spec mode" }).click();
  await until(async () => (await chatView()) === "spec");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Spec Manager", "Tests"]) && (await chatView()) === "spec", "and Spec mode, back: the spec, its name the same", { tabs: await tabs(), view: await chatView() });

  // ---- the eye in a task's box: the task kept on this Mac, and its row says so
  await page.locator(".thread-composer .composer-eye").click();
  await until(() => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${T.id}.json`), "utf8")).visibility === "shared");
  check(JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${T.id}.json`), "utf8")).visibility === "shared", "the task's eye, clicked, shares it (from before tasks were shared, it was kept here)");

  // ---- back on the first task: its column as it was left there, open
  await page.locator(".bar-back").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  await row("Add a footer").click();
  await page.locator(".bar-back").waitFor();
  await until(async () => (await side()).shown);
  check((await side()).shown, "back on the first task, its column's open, as it was left", await side());

  // ---- New chat, from a task: the Kanban
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban .bar-title").innerText()) === "Project demo", "New chat, from a task, opens its project's Kanban");

  // ---- Review Bots: at the bottom, apart from the tasks, which are few here: in the middle of the space over it
  const bots = page.locator(".kanban .kanban-bots");
  check(
    (await bots.locator("h2.divider").innerText()) === "Review Bots" && (await bots.locator('button[aria-label="New review bot"]').count()) === 1 && (await bots.locator(".bot-row").count()) === 0,
    "Review Bots: its divider, + at its right, no bots yet",
  );
  const apart = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    const scroll = box(".kanban-scroll");
    const tasks = box(".kanban-tasks");
    const bots = box(".kanban-bots");
    // Over the tasks, under them (less Review Bots' 32), and under Review Bots, inside the column's padding (4 over, 12 under).
    return { over: tasks.top - scroll.top - 4, under: bots.top - tasks.bottom - 32, bottom: scroll.bottom - 12 - bots.bottom };
  });
  check(apart.over > 20 && Math.abs(apart.over - apart.under) < 1 && Math.abs(apart.bottom) < 1, "few, the tasks are in the middle of the space over Review Bots, which is at the bottom", apart);
  await bots.locator('button[aria-label="New review bot"]').click();
  await page.locator(".bot-page").waitFor({ timeout: 5000 });
  const botPage = await page.evaluate(() => ({
    kanban: !!document.querySelector(".kanban"),
    back: document.querySelector(".bot-page .bar-back")?.getAttribute("aria-label"),
    title: document.querySelector(".bot-page .bar-title")?.textContent,
    // Its bars, top first: what each holds.
    bars: [...document.querySelectorAll(".bot-page > .bar")].map((b) => [b.querySelector(".bar-title") && "title", b.querySelector(".bar-back") && "Back"].filter(Boolean).join(" ")),
    colors: [...document.querySelectorAll(".bot-page .bot-swatch")].map((b) => b.getAttribute("aria-label")),
    picked: document.querySelector('.bot-page .bot-swatch[aria-checked="true"]')?.getAttribute("aria-label"),
    save: document.querySelector(".bot-page .bot-save button")?.disabled,
  }));
  check(
    !botPage.kanban && botPage.back === "Back to demo" && botPage.title === "New review bot" && botPage.bars.join() === "title,Back" && botPage.colors.join() === "red,orange,yellow,green,teal,blue,purple,pink" && botPage.picked === "red" && botPage.save === true,
    "+ opens a new bot's page in the Kanban's place: its title bar, New review bot, then a bar with Back; the eight colors (the first picked), Save waiting for a prompt",
    botPage,
  );
  await page.fill(".bot-page .bot-name", "Security");
  await page.locator('.bot-page .bot-swatch[aria-label="teal"]').click();
  await page.fill(".bot-page .bot-prompt", "Fail it if it leaks a secret.");
  check(
    (await page.locator(".bot-page .bar-title").innerText()) === "Security" &&
      (await page.locator('.bot-page .bot-swatch[aria-checked="true"]').getAttribute("aria-label")) === "teal" &&
      !(await page.locator(".bot-page .bot-save button").isDisabled()),
    "its name shows in the bar as it's typed, its color as it's picked; with a prompt, Save can be pressed",
  );
  // The checks' account is a stand-in, with no cloud: Save says why it can't be saved.
  await page.locator(".bot-page .bot-save button").click();
  await page.locator(".bot-page .error-note").waitFor({ timeout: 5000 });
  check((await page.locator(".bot-page .error-note").innerText()).includes("Can’t reach Dispatch’s servers"), "with no cloud (the checks' stand-in account), Save says the servers can’t be reached", await page.locator(".bot-page .error-note").innerText());
  await page.locator(".bot-page .bar-back").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".bot-page").count()) === 0 && (await page.locator(".kanban .kanban-bots .bot-row").count()) === 0, "Back goes to the Kanban, no bot made");

  // ---- New project: how it's made first; Local, named, there at once (its row, its page), then made, with no GitHub remote
  await page.locator(".sidebar-new-project .row-main").click();
  const how = await page.locator(".menu .menu-item .label").allInnerTexts();
  check(JSON.stringify(how) === JSON.stringify(["Create GitHub repo", "Existing repo", "Local"]), "New project asks how first: Create GitHub repo, Existing repo, Local", how);
  await page.locator(".menu .menu-item", { hasText: "Local" }).click();
  await page.locator('.sidebar input[placeholder="Project name"]').fill("Notes");
  await page.locator('.sidebar input[placeholder="Project name"]').press("Enter");
  const at = await page.evaluate(() => ({
    row: [...document.querySelectorAll(".sidebar .row .label.heading")].some((l) => l.textContent === "Notes"),
    spinning: document.querySelectorAll(".sidebar .row-busy").length,
    title: document.querySelector("main .bar-title")?.textContent,
  }));
  check(at.row && at.spinning === 0 && at.title === "Project Notes", "named, its row and its page are there at once, no spinner in the sidebar", at);
  const notes = await until(() => readProjects().find((p) => p.name === "Notes" && p.path), 15000);
  await page.locator(".kanban .bar-title", { hasText: "Notes" }).waitFor({ timeout: 10000 });
  const remote = notes ? execFileSync("git", ["remote"], { cwd: notes.path, env }).toString().trim() : null;
  check(!!notes && fs.existsSync(path.join(notes.path, ".git")) && remote === "", "then it's made, a repository with no remote, and its Kanban shows", notes && { path: notes.path, remote });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
