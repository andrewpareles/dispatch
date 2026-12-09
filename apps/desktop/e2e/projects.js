// Projects as named groups with a folder or none: New project (Local) named in place, made with a folder of
// its own (a git repository; Create GitHub repo's on GitHub too, as github.js checks), its settings (name, folder),
// the gear and ⋯ on its row, and chats with no folder, in a project without one (from before new
// projects had folders) or in no project. Replies come from the mock model (--mock-ai).
// Usage: node e2e/projects.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "projects");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo"); // its worktree "work"
const OTHER = path.join(WORK, "other-repo");
const EMPTY = path.join(WORK, "sketches"); // a repository with no commits yet
const HOME = path.join(WORK, "home"); // no other agents' chats
const OUT = path.join(TMP, "shots");
const TOUCHED = path.join(WORK, "should-not-exist");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, OTHER, EMPTY, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const dir of [MAIN, OTHER]) {
  fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n");
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: dir, env });
}
execFileSync("git", ["worktree", "add", "-q", "-b", "work", REPO], { cwd: MAIN, env });
execFileSync("git", ["init", "-qb", "main"], { cwd: EMPTY, env });
fs.writeFileSync(path.join(EMPTY, "notes.txt"), "a cat, in pencil\n");
// Research, from before new projects had a folder of their own: one with none.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }, { id: "p-research", name: "Research" }]));
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(DATA, ...parts), "utf8"));
const threads = () =>
  fs.existsSync(path.join(DATA, "threads"))
    ? fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson("threads", f)).sort((a, b) => a.createdAt - b.createdAt)
    : [];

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
  const mainErrors = [];
  app.process().stderr.on("data", (d) => /error/i.test(String(d)) && (mainErrors.push(String(d)), process.stdout.write(`  [main:err] ${d}`)));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });

  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const pickFolder = (dir) =>
    app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, dir);
  const heading = (name) => page.locator(".tree .row.depth-0", { has: page.locator(`.label:text-is("${name}")`) });
  /** A project's settings, from its ⋯. */
  const projectSettings = async (name) => {
    await heading(name).hover();
    await heading(name).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Settings…/ }).click();
  };
  const headings = () => page.locator(".tree .row.depth-0 .label").allTextContents();
  /** The chats' rows (each its title, * if it's the one shown) in the group the chat shown is in. */
  const tabs = () =>
    page.evaluate(() =>
      [...(document.querySelector(".tree .row.selected")?.closest(".group")?.querySelectorAll(".row[data-title]") ?? [])].map((r) => `${r.dataset.title}${r.classList.contains("selected") ? " *" : ""}`),
    );
  const settings = page.locator(".page.settings");
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });
  };
  const activeSection = () => page.locator('.settings-nav-item[data-state="active"]').textContent();
  // The section of Settings in view.
  const active = page.locator('.settings-section[data-state="active"]');
  const toggles = () => page.locator(".panel-toggles button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const projectPicker = page.locator('.new-chat button[aria-label="Project"]');
  /** Sends a message from the composer and waits for the reply to finish, saying `expect`. */
  const send = async (text, expect = "Provider") => {
    await page.fill(".composer textarea", text);
    await page.press(".composer textarea", "Enter");
    // Chats are named after the message's first line, cut at 80 characters.
    const title = text.split("\n")[0].trim().slice(0, 80);
    await page.waitForFunction((t) => document.querySelector(".tree .row.selected")?.dataset.title === t, title, { timeout: 15000 });
    await page.waitForFunction((e) => [...document.querySelectorAll(".messages-inner > .reply")].at(-1)?.textContent.includes(e), expect, { timeout: 20000 });
    await page.waitForSelector('.composer button[aria-label="Send"]', { timeout: 15000 });
  };

  // ---- New project, in New chat's ⋯: how it's made (Create GitHub repo, Existing repo, Local), then, made here, its name
  /** New chat's ⋯, opened: its entries. */
  const newChatMenu = async () => {
    const row = page.locator(".sidebar-top .row", { hasText: "New chat" });
    await row.hover();
    await row.locator('button[aria-label="More"]').click();
    return page.locator(".menu .menu-item .label").allInnerTexts();
  };
  /** Its New project, then how: its submenu's entries, as they are before one's chosen. */
  const newProject = async (how) => {
    await page.getByRole("menuitem", { name: /New project/ }).click();
    await page.getByRole("menuitem", { name: how }).waitFor();
    const ways = await page.locator(".menu").last().locator(".menu-item .label").allInnerTexts();
    await page.getByRole("menuitem", { name: how }).click();
    return ways;
  };
  const top = await page.locator(".sidebar-top .row .label").allInnerTexts();
  const entries = await newChatMenu();
  check(same(top, ["New chat", "Plugins"]) && same(entries, ["New project"]), "New project is in New chat's ⋯ (and a row at the sidebar's bottom), not at its top", { top, entries });
  const ways = await newProject("Local");
  check(same(ways, ["Create GitHub repo", "Existing repo", "Local"]), "it's made by creating a GitHub repo, from an existing one, or locally", ways);
  const nameInput = page.locator(".tree .row-input");
  await nameInput.waitFor();
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  check(
    await page.locator(".tree > .group").last().evaluate((el) => !!el.querySelector(".row-input")),
    "its name is typed in place, under the projects, with no dialog or page",
  );
  check((await settings.count()) === 0 && (await page.locator(".new-chat").count()) === 1, "nothing else opens yet");
  await page.keyboard.press("Escape");
  await nameInput.waitFor({ state: "detached" });
  check(same(await headings(), ["demo", "Research"]) && readJson("projects.json").length === 2, "Escape: no project");
  await newChatMenu();
  await newProject("Local");
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  await page.keyboard.type("My Notes");
  await shot("naming");
  await page.keyboard.press("Enter");
  await heading("My Notes").waitFor({ timeout: 15000 });
  // Its row and page are there at once; then it's made, its Kanban shown.
  await page.waitForFunction(() => document.querySelector(".kanban .bar-title")?.textContent === "Project My Notes", null, { timeout: 15000 });
  check(same(await headings(), ["demo", "Research", "My Notes"]), "Enter: the project, under the others", await headings());
  const made = readJson("projects.json").find((p) => p.name === "My Notes");
  const madeLog = made?.path ? execFileSync("git", ["log", "--format=%s"], { cwd: made.path, env }).toString().trim() : null;
  check(
    made?.path === path.join(DATA, "projects", "My-Notes") && fs.readFileSync(path.join(made.path, "README.md"), "utf8") === "# My Notes\n" && madeLog === "Initial commit",
    "made with a folder of its name where new projects go (for data of its own, as here, a folder in that), a git repository with its README committed",
    { made, madeLog },
  );
  check((await settings.count()) === 0 && ((await projectPicker.textContent()) ?? "").includes("My Notes"), "nothing else opens: the new-chat page is on it");
  const saved = readJson("projects.json").find((p) => p.name === "Research");

  // ---- double-clicking the space under the projects does what New project does: how it's made, then its name
  const spot = (where) =>
    page.locator(".tree").evaluate((tree, where) => {
      const box = tree.getBoundingClientRect();
      const groups = [...tree.children].map((g) => g.getBoundingClientRect());
      const y = where === "under" ? (groups.at(-1).bottom + box.bottom) / 2 : (groups[0].bottom + groups[1].top) / 2;
      return { x: box.left + box.width / 2, y };
    }, where);
  await heading("Research").dblclick();
  const between = await spot("between");
  await page.mouse.dblclick(between.x, between.y);
  await sleep(300);
  check((await nameInput.count()) === 0, "double-clicking a project, or the space between two, starts nothing");
  const under = await spot("under");
  await page.mouse.dblclick(under.x, under.y);
  await page.getByRole("menuitem", { name: "Local" }).click({ timeout: 5000 });
  await nameInput.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  check(
    await page.locator(".tree > .group").last().evaluate((el) => !!el.querySelector(".row-input")),
    "double-clicking the space under the projects starts a new one there, as New project does",
  );
  await shot("double-click-naming");
  await page.keyboard.press("Escape");
  await nameInput.waitFor({ state: "detached" });

  // ---- its settings, from ⋯; nothing pops up over a project on hover
  await heading("demo").hover();
  await sleep(1000);
  check((await page.locator("[data-radix-popper-content-wrapper]").count()) === 0, "hovering a project shows nothing beside it");
  await projectSettings("demo");
  await settings.waitFor();
  check((await activeSection()) === "demo", "its ⋯'s Settings… opens the project's settings", await activeSection());
  check(
    (await active.locator(".project-folder-setting .folder-name").textContent()) === "demo-repo" &&
      (await active.locator(".project-folder-setting .folder-path").textContent()) === MAIN,
    "its folder, by name and path",
  );
  await closeSettings();
  await heading("Research").hover();
  const buttons = await heading("Research").evaluate((row) => ({
    labels: [...row.querySelectorAll(".row-buttons button")].map((e) => e.getAttribute("aria-label")),
    // From ⋯'s right to the row's.
    atRight: Math.round(row.getBoundingClientRect().right - row.querySelector('.row-buttons button[aria-label="More"]').getBoundingClientRect().right),
  }));
  check(same(buttons.labels, ["More"]) && buttons.atRight <= 4, "its buttons: just ⋯ (its settings in it), at its right (the row, clicked, opens its Kanban)", buttons);
  await projectSettings("Research");
  await settings.waitFor();
  check((await activeSection()) === "Research", "Settings… opens the project's settings", await activeSection());
  const nav = await page
    .locator(".settings-nav-item")
    .evaluateAll((items) => items.map((el) => `${el.textContent}${el.firstElementChild?.matches("svg.lucide-package") ? " +box" : ""}`));
  check(
    same(nav.slice(-3), ["demo +box", "Research +box", "My Notes +box"]) && nav.slice(0, -3).every((n) => !n.includes("+box")),
    "in settings, each project has a box icon before its name, and nothing else does",
    nav,
  );
  check(
    (await active.locator("input").inputValue()) === "Research" && (await active.getByRole("button", { name: "Add folder…" }).isVisible()),
    "showing its name, and its folder, none, to add",
  );
  await shot("project-settings");
  await closeSettings();

  // ---- the new chat's project: its own icon, and Don't work in a project below Choose folder…
  check((await projectPicker.locator("svg").first().getAttribute("class")).includes("lucide-package"), "the project picker has the project icon, not a folder");
  await projectPicker.click();
  const options = await page.getByRole("option").evaluateAll((els) =>
    els.map((e) => ({ text: e.textContent, icon: e.querySelector("svg:not(.lucide-check)")?.getAttribute("class") ?? null })),
  );
  check(
    same(options.map((o) => o.text), ["Don’t work in a project", "Choose folder…", "demo", "Research", "My Notes"]) &&
      options[0].icon?.includes("lucide-x") &&
      options[1].icon?.includes("lucide-folder-plus") &&
      options.slice(2).every((o) => o.icon?.includes("lucide-package")),
    "its list: ✕ Don't work in a project, Choose folder…, then the projects with the project icon",
    options,
  );
  await shot("project-picker");
  await page.getByRole("option", { name: "Don’t work in a project" }).click();
  const picked = await projectPicker.evaluate((el) => ({ text: el.textContent, icon: el.querySelector("svg").getAttribute("class") }));
  check(picked.text === "Don’t work in a project" && picked.icon.includes("lucide-x"), "picked, it shows ✕", picked);
  check((await page.locator('.new-chat button[aria-label="Worktree"]').count()) === 0, "with no worktree to pick");
  check(same(await toggles(), ["Side panel"]), "and only the side panel's button: no folder for a terminal", await toggles());

  // ---- a chat in no project: no folder, no tools that need one
  const toolMessage = `/tool bash {"command": "touch ${TOUCHED}"}`;
  await send(toolMessage, "Tool result");
  await sleep(500);
  const toolReply = await page.locator(".messages-inner > .reply").last().textContent();
  const loose = threads()[0];
  check(loose?.projectId === null && loose.worktreePath === null && loose.worktreeLabel === "", "saved with no project and no folder", loose && { projectId: loose.projectId, worktreePath: loose.worktreePath });
  check(
    !fs.existsSync(TOUCHED) && (await page.locator(".approval").count()) === 0 && /bash/.test(toolReply),
    "it can't run commands: its model has no shell, and is told so",
    { touched: fs.existsSync(TOUCHED), toolReply },
  );
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.waitForFunction(() => document.querySelector(".new-chat"));
  check(((await projectPicker.textContent()) ?? "").includes("Don’t work in a project"), "New chat starts another chat in no project");
  await send("hello plain");
  check((await page.locator(".messages .run-button").count()) === 0, "a command in its reply gets no ▶: no terminal to run it in");
  check(same(await headings(), ["demo", "Research", "My Notes", "No Project"]), "chats in no project are under No Project, below the projects", await headings());
  check(same(await tabs(), [toolMessage.slice(0, 80), "hello plain *"]), "each a row under it, the one shown selected", await tabs());

  // ---- a chat in a project with no folder
  await heading("Research").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".new-chat"));
  check(((await projectPicker.textContent()) ?? "").includes("Research") && (await heading("Research").evaluate((el) => el.classList.contains("selected"))), "clicking a project with no folder opens its Kanban, its box to start a chat there");
  check((await heading("Research").locator(".caret").count()) === 0, "it has nothing to expand");
  await send("plan the launch");
  const planned = threads().find((t) => t.title === "plan the launch");
  check(planned?.projectId === saved.id && planned.worktreePath === null, "saved in the project, with no folder", planned && { projectId: planned.projectId, worktreePath: planned.worktreePath });
  check(same(await toggles(), ["Side panel"]), "no terminal there either", await toggles());
  await page.locator(".row.depth-1", { has: page.locator('.label:text-is("work")') }).click();
  await page.waitForFunction(() => document.querySelector(".row.depth-1.selected .label")?.textContent === "work");
  check(same(await toggles(), ["Side panel"]), "a worktree has the side panel's (its terminal being a tab in it)", await toggles());
  await heading("Research").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".kanban .bar-title")?.textContent === "Project Research");
  check(
    (await heading("Research").evaluate((el) => el.classList.contains("selected"))) && (await page.locator('.tree .row[data-title="plan the launch"]').count()) === 1,
    "back on the project: its Kanban, its chat a row under it",
  );
  await page.locator('.tree .row[data-title="plan the launch"] .row-main').click();
  await page.waitForFunction(() => document.querySelector(".tree .row.selected")?.dataset.title === "plan the launch");
  check(same(await tabs(), ["plan the launch *"]), "its chat's row opens it", await tabs());

  // ---- giving it a folder later: its chats from before stay, under No folder
  await projectSettings("Research");
  await settings.waitFor();
  await pickFolder(path.join(OTHER, "README.md").replace("/README.md", ""));
  await active.getByRole("button", { name: "Add folder…" }).click();
  await active.locator(".project-folder-setting").waitFor();
  const name = active.locator("input");
  await name.fill("Launch");
  await name.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".tree .row.depth-0 .label")].some((l) => l.textContent === "Launch"));
  check(same(await headings(), ["demo", "Launch", "My Notes", "No Project"]), "renaming it in its settings renames it in the sidebar", await headings());
  check(readJson("projects.json").find((p) => p.id === saved.id)?.path === OTHER, "and its folder is saved");
  await closeSettings();
  await page.locator(".row.depth-1", { has: page.locator('.label:text-is("No folder")') }).waitFor();
  check((await heading("Launch").locator(".caret").count()) === 1, "now it expands, to its folder's worktrees");
  check(
    (await page.locator(".row.depth-1", { has: page.locator('.label:text-is("No folder")') }).count()) === 1 &&
      (await page.locator('.row.depth-2.selected[data-title="plan the launch"]').count()) === 1,
    "and its chat from before is under a row of its own, No folder, still open",
    await tabs(),
  );
  await page.locator(".row.depth-1", { has: page.locator('.label:text-is("work")') }).click();
  await page.waitForFunction(() => document.querySelector(".row.depth-1.selected .label")?.textContent === "work");
  await page.locator(".row.depth-1", { has: page.locator('.label:text-is("No folder")') }).click();
  await page.waitForFunction(() => document.querySelector(".tree .row.selected")?.dataset.title === "plan the launch");
  check(true, "clicking No folder shows it again");
  await heading("Launch").hover();
  await projectSettings("Launch");
  await settings.waitFor();
  await pickFolder(MAIN);
  await active.getByRole("button", { name: "Remove folder" }).click();
  await active.getByRole("button", { name: "Add folder…" }).click();
  await active.locator(".error").waitFor();
  check((await active.locator(".error").textContent()) === "That folder is already demo’s.", "a folder is one project's at a time", await active.locator(".error").textContent());
  await closeSettings();
  check((await heading("Launch").locator(".caret").count()) === 0 && !("path" in readJson("projects.json").find((p) => p.id === saved.id)), "× took its folder away");

  // ---- removing a project without a folder asks first too
  await heading("Launch").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  const alert = page.getByRole("alertdialog");
  await alert.waitFor({ timeout: 5000 });
  check(
    (await alert.locator(".alert-title").textContent()) === "Remove “Launch”?" &&
      (await alert.locator(".alert-description").textContent()) === "Are you sure you want to remove this project from the sidebar?",
    "Remove… on a project without a folder asks first",
    await alert.textContent(),
  );
  await alert.getByRole("button", { name: "Remove" }).click();
  await heading("Launch").waitFor({ state: "detached", timeout: 5000 });
  check(same(await headings(), ["demo", "My Notes", "No Project"]) && fs.existsSync(path.join(DATA, "threads", `${planned.id}.json`)), "Remove takes it out of the app; its chat is still on disk", await headings());

  // ---- a folder with no commits yet (a project from its folder, chosen in New chat's project list): nothing to branch a
  // worktree from, so its chats work in the folder itself
  const erred = mainErrors.length;
  const worktreesOf = (dir) => execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: dir, env }).toString().split("\n").filter((l) => l.startsWith("worktree ")).length;
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.waitForSelector(".new-chat");
  await pickFolder(EMPTY);
  await projectPicker.click();
  await page.getByRole("option", { name: "Choose folder…" }).click();
  await heading("sketches").waitFor({ timeout: 5000 });
  const newWorktree = async () => {
    await heading("sketches").hover();
    await heading("sketches").locator(".row-main").click();
    await page.waitForFunction(() => document.querySelector(".new-chat"));
  };
  await newWorktree();
  const view = '/tool str_replace_based_edit_tool {"command": "view", "path": "notes.txt"}';
  await send(view, "Tool result");
  const sketch = threads().find((t) => t.title === view);
  check(
    sketch?.worktreePath === EMPTY && sketch.worktreeLabel === "main" && worktreesOf(EMPTY) === 1,
    "New worktree in a folder with no commits: the chat works in the folder itself, with no worktree made",
    sketch && { worktreePath: sketch.worktreePath, label: sketch.worktreeLabel, worktrees: worktreesOf(EMPTY) },
  );
  const readReply = await page.locator(".messages-inner > .reply").last().textContent();
  check(readReply.includes("a cat, in pencil"), "and its agent reads the folder's files", readReply);
  const folderRow = page.locator(".row.depth-1", { has: page.locator(".label", { hasText: view }) });
  check(
    (await folderRow.count()) === 1 && (await folderRow.evaluate((el, title) => el.classList.contains("selected") && el.dataset.title === title, view)),
    "its row is the folder's, named for its chat, and shows the chat",
    await tabs(),
  );
  await folderRow.click({ button: "right" });
  const folderMenu = await page.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  check(
    !folderMenu.some((t) => /^(Archive|Delete)/.test(t)) && folderMenu.some((t) => /^Rename/.test(t)),
    "its menu can't archive the folder (it isn't Dispatch's own) or delete it; its Rename is its chat's, as its row's named",
    folderMenu,
  );
  const sidePanel = page.locator('.panel-toggles button[aria-label="Side panel"]');
  if ((await sidePanel.getAttribute("aria-pressed")) !== "true") await sidePanel.click();
  const changesTab = page.locator(".side-tabs .side-tab", { hasText: "Changes" });
  if ((await changesTab.count()) === 0) {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await page.click('.side-new-option:has-text("Changes")');
  } else await changesTab.locator(".side-tab-main").click();
  const listed = await page.locator(".side-body", { hasText: "notes.txt" }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  check(listed, "its Changes: the files not committed yet", await page.evaluate(() => ({ tabs: [...document.querySelectorAll(".side-tabs .side-tab .label")].map((e) => e.textContent), body: document.querySelector(".side-body")?.innerText.slice(0, 600) })));
  await shot("no-commits");

  // Once it has a commit, a new chat gets a worktree of its own again, and the folder's row stays with its chat.
  execFileSync("git", ["add", "."], { cwd: EMPTY, env });
  execFileSync("git", ["commit", "-qm", "first"], { cwd: EMPTY, env });
  await newWorktree();
  await send("ink it");
  const inked = threads().find((t) => t.title === "ink it");
  check(
    !!inked?.worktreePath && inked.worktreePath !== EMPTY && worktreesOf(EMPTY) === 2 && (await folderRow.count()) === 1,
    "once it has a commit, New worktree makes a worktree again; the folder's row stays",
    inked && { worktreePath: inked.worktreePath, worktrees: worktreesOf(EMPTY), folderRows: await folderRow.count() },
  );
  check(mainErrors.length === erred, "and nothing failed in the app", mainErrors.slice(erred));

  // ---- its folder gone: New chat says so (its page shows at once; then it's back where it was started, saying why)
  fs.rmSync(EMPTY, { recursive: true, force: true });
  await newWorktree();
  await page.fill(".composer textarea", "still there?");
  const logged = logs.length;
  await page.press(".composer textarea", "Enter");
  const said = page.getByRole("alertdialog");
  const gone = await said.locator(".alert-description").textContent({ timeout: 10000 }).catch(() => null);
  const back = { page: await page.locator(".new-chat").count(), typed: await page.locator(".new-chat .composer textarea").inputValue().catch(() => null) };
  check(gone === `${EMPTY} isn’t there any more.` && back.page === 1, "New chat in a project whose folder is gone says so, back on the new chat page", { gone, back });
  if (gone !== null) await said.getByRole("button").first().click();
  // What it said is in the console too, as what goes wrong is: that, and nothing else.
  logs.splice(logged, logs.length - logged, ...logs.slice(logged).filter((l) => !l.includes(`${EMPTY} isn’t there any more.`)));

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
