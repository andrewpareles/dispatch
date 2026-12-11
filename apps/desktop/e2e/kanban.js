// The Kanban (docs/design.md, The Kanban): a project's home, its tasks a table in groups from the top and the new chat's
// input box kept at the bottom, no tabs and no column beside it. Enter starts a task and opens it; ⌘Enter adds it to
// Unassigned, whose rows have Start. The place by Send (the org's icon, shared with the org; a laptop, kept on this Mac) says where
// a task goes, new ones starting as the project's last (at first, shared), and each row shows its own, set as it was made:
// nothing switches it after. A task (docs/design.md, A task): Back,
// then Spec Manager, its agents' tabs (each a branch of its own; + adds one, × deletes it after asking), and Tests last.
// The sidebar has a row per project, nothing under it: clicked, its Kanban. Plugins is at the sidebar's top, New project
// and Settings at its bottom.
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

  // ---- the Kanban, the project's home: its bar's title, no tabs, no column, the box at the bottom, shared (the org's icon)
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
      icon: kanban?.querySelector(".composer-eye svg")?.getAttribute("class").split(" ").find((c) => c.startsWith("lucide-")),
    };
  });
  check(
    home.title === "Project demo" && home.tabs === 0 && home.toggles === 0 && home.boxAtBottom && home.eye === "Shared with your org" && home.icon === "lucide-users",
    "the Kanban: Project and the project's name, no tabs or column, the box at the bottom, the org's icon by Send: shared with the org",
    home,
  );
  check((await groupOf("Plan the work")) === "ready", "the task already there is Ready", await groupOf("Plan the work"));
  const ends = { top: await page.locator(".sidebar-top .row-main .label").allInnerTexts(), bottom: await page.locator(".sidebar-bottom .row-main .label").allInnerTexts() };
  check(JSON.stringify(ends) === JSON.stringify({ top: ["Plugins"], bottom: ["New project", "Settings"] }), "Plugins is at the sidebar's top, New project and Settings at its bottom", ends);
  await shot("kanban");

  // ---- ⌘Enter: to Unassigned, shared as the place by Send says, the Kanban still shown; who made it and where, kept on it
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

  // ---- the place, switched to a laptop: the next task's kept on this Mac, and the project remembers it
  /** The Kanban's rows: what's at each one's very left, where its title starts, its size, its background's height, its group. */
  const taskRows = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".kanban .task-row")].map((r) => {
        const b = r.getBoundingClientRect();
        return {
          title: r.dataset.title,
          first: r.firstElementChild?.className,
          label: r.querySelector(".label").getBoundingClientRect().left,
          h: b.height,
          w: b.width,
          top: b.top,
          bottom: b.bottom,
          background: getComputedStyle(r, "::before").height,
          group: r.closest(".kanban-group")?.dataset.group,
        };
      }),
    );
  await page.locator(".kanban .composer-eye").click();
  const shut = await page.locator(".kanban .composer-eye").evaluate((el) => ({ label: el.getAttribute("aria-label"), icon: el.querySelector("svg").getAttribute("class").split(" ").find((c) => c.startsWith("lucide-")) }));
  check(shut.label === "Only on this Mac" && shut.icon === "lucide-laptop", "clicked, it's a laptop: Only on this Mac", shut);
  await page.fill(box, "Private chore");
  await page.press(box, `${mod}+Enter`);
  const chore = await until(() => savedTitled("Private chore"));
  check(chore?.visibility === "private", "so the next task's kept on this Mac", chore?.visibility);
  await row("Private chore").waitFor({ timeout: 5000 }).catch(() => {});
  /** Where a task's row says it is: its tooltip's words and its icon. */
  const place = (title) => row(title).locator(".task-place").evaluate((el) => `${el.getAttribute("aria-label")} ${el.querySelector("svg").getAttribute("class").split(" ").find((c) => c.startsWith("lucide-"))}`);
  const placed = { chore: await place("Private chore"), docs: await place("Write the docs") };
  check(placed.chore === "Only on this Mac lucide-laptop" && placed.docs === "Shared with your org lucide-users", "its row shows a laptop (Only on this Mac); the shared one's, the org's icon (Shared with your org)", placed);
  // (The task already there, from before tasks were shared, is kept on this Mac too.)
  const kept = await taskRows();
  const mine = ["Plan the work", "Private chore"];
  const places = await page.evaluate(() => {
    const probe = document.body.appendChild(Object.assign(document.createElement("span"), { style: "color: var(--muted)" }));
    const muted = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll(".kanban .task-row")].map((r) => {
      const place = r.querySelector(":scope > .task-title > .task-place");
      const icon = place?.querySelector("svg");
      return {
        title: r.dataset.title,
        // Its columns, in order: where it is and its title, its changes, its pull request, who made it, when, its buttons.
        columns: [...r.children].map((el) => el.className),
        // What's at its title's column's start, in order: where it is, then its title.
        start: [...r.firstElementChild.children].slice(0, 2).map((el) => el.className),
        icon: icon?.getAttribute("class").split(" ").find((c) => c.startsWith("lucide-")) ?? null,
        size: icon ? icon.getBoundingClientRect().width : null,
        muted: !!place && getComputedStyle(place).color === muted,
        // From the icon's right to the title's left, as a list item's icon is.
        apart: place ? Math.round(r.querySelector(":scope > .task-title > .label").getBoundingClientRect().left - place.getBoundingClientRect().right) : null,
      };
    });
  });
  check(
    places.every(
      (p) =>
        p.icon === (mine.includes(p.title) ? "lucide-laptop" : "lucide-users") &&
        JSON.stringify(p.columns) === JSON.stringify(["task-title", "task-changes", "task-pr", "task-person", "task-time", "task-actions"]) &&
        JSON.stringify(p.start) === JSON.stringify(["task-place", "label"]) &&
        p.size === 14 &&
        p.muted &&
        p.apart === 8,
    ) &&
      kept.some((r) => !mine.includes(r.title)) &&
      kept.every((r) => r.first === "task-title" && Math.abs(r.label - kept[0].label) < 0.01),
    "every row's columns the same, nothing before its title's: where it is first, as a list item's icon (14, muted, 8 before its title): a laptop, kept on this Mac; the org's icon, shared; so every row's title is in line",
    { kept, places },
  );
  // Its filters: a row over the table, not in the bar (its title alone), 8 over its head, at its right, the last as far in as
  // a row's ⋯ (2). Only on this Mac on, only this Mac's tasks show; off again, all do.
  const filterRow = await page.evaluate(() => {
    const filters = document.querySelector(".kanban-filters");
    const head = document.querySelector(".kanban-head").getBoundingClientRect();
    const row = document.querySelector(".kanban .task-row").getBoundingClientRect();
    const last = filters?.lastElementChild?.lastElementChild?.getBoundingClientRect();
    return {
      bar: [...document.querySelector(".kanban > .bar").children].map((el) => el.className),
      first: !!filters && filters === document.querySelector(".kanban-tasks").firstElementChild,
      height: filters?.getBoundingClientRect().height,
      over: filters && Math.round(head.top - filters.getBoundingClientRect().bottom),
      end: last && Math.round(row.right - last.right),
    };
  });
  check(
    JSON.stringify(filterRow.bar) === JSON.stringify(["bar-title"]) && filterRow.first && filterRow.height === 24 && filterRow.over === 8 && filterRow.end === 2,
    "its filters: a row over the table (the bar its title alone), 24 tall, 8 over its head, at its right, the last as far in as a row's ⋯ (2)",
    filterRow,
  );
  const shownRows = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title).sort());
  const allRows = await shownRows();
  const localFilter = page.locator('.kanban-filters button[aria-label="Only on this Mac"]');
  await localFilter.click();
  const onlyLocal = await until(async () => {
    const titles = await shownRows();
    return titles.length < allRows.length && titles;
  }, 3000);
  await localFilter.click();
  const allAgain = await until(async () => {
    const titles = await shownRows();
    return titles.length === allRows.length && titles;
  }, 3000);
  check(
    JSON.stringify(onlyLocal) === JSON.stringify(allRows.filter((t) => mine.includes(t))) && JSON.stringify(allAgain) === JSON.stringify(allRows),
    "Only on this Mac on, only this Mac's tasks show; off again, all do",
    { allRows, onlyLocal, allAgain },
  );
  // A name is as dark as what it names: a group's, the table's head's and PR Reviewers' words are --text, as the titles under them.
  const darkness = await page.evaluate(() => {
    const color = (q) => {
      const el = document.querySelector(q);
      return el && getComputedStyle(el).color;
    };
    return { title: color(".kanban .task-row .task-title > .label"), group: color(".kanban-heading > .label"), head: color(".kanban-head > span"), bots: color(".kanban-bots-head > .divider") };
  });
  check(
    !!darkness.title && darkness.group === darkness.title && darkness.head === darkness.title && darkness.bots === darkness.title,
    "a group's name, the table's head and PR Reviewers are as dark as the titles under them (--text), never lighter",
    darkness,
  );
  // A tooltip darkens nothing: what it's on (a row's place) looks the same once it shows as when it's just pointed at (it sits
  // 6 over it; a shadow would fall on it).
  const tipLightness = async (clip) => {
    const png = await page.screenshot({ clip });
    return app.evaluate(({ nativeImage }, b64) => {
      const bitmap = nativeImage.createFromBuffer(Buffer.from(b64, "base64")).toBitmap();
      let sum = 0;
      for (let i = 0; i < bitmap.length; i += 4) sum += (bitmap[i] + bitmap[i + 1] + bitmap[i + 2]) / 3;
      return sum / (bitmap.length / 4);
    }, png.toString("base64"));
  };
  const tipTarget = row("Private chore").locator(".task-place");
  const tipBox = await tipTarget.boundingBox();
  const tipClip = { x: Math.round(tipBox.x), y: Math.round(tipBox.y), width: Math.round(tipBox.width), height: Math.round(tipBox.height) };
  await tipTarget.hover();
  await sleep(120);
  const tipPointed = await tipLightness(tipClip);
  await page.locator(".tooltip").waitFor();
  await sleep(300);
  const tipShown = await tipLightness(tipClip);
  check(Math.abs(tipShown - tipPointed) < 0.5, "a tooltip darkens nothing: what it's on looks the same once it shows", { tipPointed, tipShown });
  // Its ⋯, shown on hover, as far in from its end as from its background's top and bottom: 2, as a sidebar row's.
  await row("Private chore").hover();
  const moreAt = await row("Private chore").evaluate((r) => {
    const more = r.querySelector('.task-actions > .row-buttons button[aria-label="More"]');
    if (!more) return null;
    const b = r.getBoundingClientRect();
    const m = more.getBoundingClientRect();
    const inset = parseFloat(getComputedStyle(r, "::before").top);
    return { end: b.right - m.right, top: m.top - (b.top + inset), bottom: b.bottom - inset - m.bottom };
  });
  check(
    moreAt !== null && Math.abs(moreAt.end - 2) < 0.01 && Math.abs(moreAt.top - 2) < 0.01 && Math.abs(moreAt.bottom - 2) < 0.01,
    "its ⋯, shown on hover, 2 in from its end, as from its background's top and bottom, as a sidebar row's",
    moreAt,
  );
  await page.mouse.move(330, 400);
  const inputBox = await page.locator(".kanban .new-chat-box").evaluate((el) => el.getBoundingClientRect().width);
  // Rows of one group, one after the other: the space between them, none.
  const between = kept.slice(1).flatMap((r, i) => (r.group === kept[i].group ? [r.top - kept[i].bottom] : []));
  check(
    kept.every((r) => r.h === 30 && r.background === "28px" && r.w === inputBox) && inputBox === 800 && between.length > 0 && between.every((gap) => gap === 0),
    "each row 30 tall, its background 28 (1 in from its top and bottom), touching the next, in a column 800 wide (at most), as wide as the input box under it",
    {
      rows: kept.map(({ title, h, background, w, group }) => ({ title, h, background, w, group })),
      between,
      inputBox,
      scroll: await page.locator(".kanban-scroll").evaluate((el) => ({ width: el.getBoundingClientRect().width, padding: [getComputedStyle(el).paddingLeft, getComputedStyle(el).paddingRight] })),
    },
  );
  // Over them, the table's head: its columns' names, each in its column, Task as far in as the rows' places.
  const tableHead = await page.evaluate(() => {
    const head = document.querySelector(".kanban .kanban-head");
    const row = document.querySelector(".kanban .task-row");
    if (!head || !row) return null;
    const task = head.firstElementChild;
    const lefts = (el) => [...el.children].map((c) => Math.round(c.getBoundingClientRect().left));
    return {
      words: [...head.children].map((el) => el.textContent),
      columns: JSON.stringify(lefts(head)) === JSON.stringify(lefts(row)),
      task: task.getBoundingClientRect().left + parseFloat(getComputedStyle(task).paddingLeft) - row.querySelector(".task-place").getBoundingClientRect().left,
    };
  });
  check(
    !!tableHead && JSON.stringify(tableHead.words) === JSON.stringify(["Task", "Changes", "PR", "By", "Updated", ""]) && tableHead.columns && Math.abs(tableHead.task) < 0.01,
    "over them, the table's head: Task, Changes, PR, By, Updated, each over its column, Task as far in as the rows' places",
    tableHead,
  );
  check((await page.evaluate(() => localStorage.getItem("task-visibility:p-demo"))) === "private", "the project remembers it: kept on this Mac");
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
  // Its place was set as it was made: its own box has none to switch it.
  await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 }).catch(() => {});
  const taskPlace = { box: await page.locator(".thread-composer").count(), places: await page.locator(".thread-composer .composer-eye").count() };
  check(taskPlace.box === 1 && taskPlace.places === 0, "its box has no place: it's set as a task's made, not switched", taskPlace);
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
  const sidebarRows = await page.locator(".sidebar .tree .row .label").allInnerTexts();
  check(JSON.stringify(sidebarRows) === JSON.stringify(["demo"]), "the sidebar has no row for it, nor for its task: only the project's", sidebarRows);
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

  // ---- a task's place, set as it's made, isn't switched after: the task (kept on this Mac, from before tasks were shared) has
  // none in its Spec Manager's box, and back on the Kanban, its row still says so, a laptop that only shows
  const inBox = await page.locator(".thread-composer .composer-eye").count();
  await page.locator(".bar-back").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  const unswitched = {
    inBox,
    row: await place(T.title),
    button: await row(T.title).locator(".task-place").evaluate((el) => !!el.closest("button")),
    saved: JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${T.id}.json`), "utf8")).visibility ?? null,
  };
  check(
    unswitched.inBox === 0 && unswitched.row === "Only on this Mac lucide-laptop" && !unswitched.button && unswitched.saved !== "shared",
    "a task's place isn't switched after it's made: none in its Spec Manager's box; back on the Kanban, its row still shows a laptop, Only on this Mac, that only shows",
    unswitched,
  );

  // ---- back on the first task: its column as it was left there, open
  await row("Add a footer").click();
  await page.locator(".bar-back").waitFor();
  await until(async () => (await side()).shown);
  check((await side()).shown, "back on the first task, its column's open, as it was left", await side());

  // ---- the project's row in the sidebar, from a task: its Kanban
  await page.locator(".sidebar .tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban .bar-title").innerText()) === "Project demo", "the project's row, clicked from a task, opens its Kanban");

  // ---- PR Reviewers: at the bottom, apart from the tasks, which are few here but from the top all the same
  const bots = page.locator(".kanban .kanban-bots");
  check(
    (await bots.locator("h2.divider").innerText()) === "PR Reviewers" && (await bots.locator('button[aria-label="New PR Reviewer"]').count()) === 1 && (await bots.locator(".bot-row").count()) === 0,
    "PR Reviewers: its divider, + at its right, no bots yet",
  );
  // Until GitHub's linked (PR reviewers go by it): Connect GitHub, a small primary button, left of its +; it links it (the
  // checks' stand-in at once, so its Waiting for GitHub… doesn't show), and goes.
  const head = () => bots.locator(".kanban-bots-head").evaluate((el) => [...el.children].map((c) => (c.matches("h2") ? "divider" : (c.getAttribute("aria-label") ?? c.textContent))));
  const connect = bots.locator(".kanban-bots-head .kanban-bots-github");
  const unlinked = { head: await head(), look: await connect.evaluate((el) => el.className) };
  check(
    JSON.stringify(unlinked.head) === JSON.stringify(["divider", "Connect GitHub", "New PR Reviewer"]) && unlinked.look.split(" ").includes("primary") && unlinked.look.split(" ").includes("small"),
    "until GitHub's linked, Connect GitHub, a small primary button, left of its +",
    unlinked,
  );
  await connect.click();
  const linked = await connect.waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  check(linked && JSON.stringify(await head()) === JSON.stringify(["divider", "New PR Reviewer"]), "Connect GitHub links it, and goes: the divider and its + alone", await head());
  const apart = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    const bar = box(".kanban > .bar");
    const scroll = box(".kanban-scroll");
    const tasks = box(".kanban-tasks");
    const bots = box(".kanban-bots");
    // From the bar to the tasks, from them to PR Reviewers, and under PR Reviewers, inside the column's padding (12 under).
    return { over: tasks.top - bar.bottom, under: bots.top - tasks.bottom, bottom: scroll.bottom - 12 - bots.bottom };
  });
  check(
    Math.abs(apart.over - 16) < 0.01 && apart.under >= 32 && Math.abs(apart.bottom) < 1,
    "few, the tasks are from the top all the same, 16 under the bar (never centered); PR Reviewers at the bottom, 32 under them at least",
    apart,
  );
  await bots.locator('button[aria-label="New PR Reviewer"]').click();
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
    !botPage.kanban && botPage.back === "Back to demo" && botPage.title === "New PR Reviewer" && botPage.bars.join() === "title,Back" && botPage.colors.join() === "red,orange,yellow,green,teal,blue,purple,pink" && botPage.picked === "red" && botPage.save === true,
    "+ opens a new bot's page in the Kanban's place: its title bar, New PR Reviewer, then a bar with Back; the eight colors (the first picked), Save waiting for a prompt",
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
  // The checks' account is a stand-in, with no cloud: Save says why it can't be saved, in a popup (docs/design.md, Error popup).
  await page.locator(".bot-page .bot-save button").click();
  const unsaved = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t save the reviewer" }) });
  await unsaved.waitFor({ timeout: 5000 }).catch(() => {});
  const why = await unsaved.locator(".error-popup-message").innerText({ timeout: 1000 }).catch(() => null);
  check(why?.includes("Can’t reach Dispatch’s servers"), "with no cloud (the checks' stand-in account), Save says, in a popup, that the servers can’t be reached", why);
  await page.locator(".bot-page .bar-back").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".bot-page").count()) === 0 && (await page.locator(".kanban .kanban-bots .bot-row").count()) === 0, "Back goes to the Kanban, no bot made");

  // ---- New project: how it's made first; Local, named, there at once (its row, its page), then made, with no GitHub remote
  await page.locator(".sidebar-bottom .row-main", { hasText: "New project" }).click();
  const how = await page.locator(".menu .menu-item .label").allInnerTexts();
  check(JSON.stringify(how) === JSON.stringify(["Existing GitHub Repo", "New GitHub Repo", "Local"]), "New project asks how first: Existing GitHub Repo, New GitHub Repo, Local", how);
  await page.locator(".menu .menu-item", { hasText: "Local" }).click();
  await page.locator('.sidebar input[placeholder="Project name"]').fill("Notes");
  await page.locator('.sidebar input[placeholder="Project name"]').press("Enter");
  const at = await page.evaluate(() => ({
    row: [...document.querySelectorAll(".sidebar .tree .row .label")].some((l) => l.textContent === "Notes"),
    spinning: document.querySelectorAll(".sidebar .tree .spin").length,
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
