// The app end to end, driven through the mock agent (--mock-ai), which works as the real ones do (its own tools, and
// Dispatch's over MCP), in the built app, hidden: a project's board, its tests found in the repo; its settings, changed in
// place (tests inline; reviewers and skills as Markdown files); the box at the bottom (⌘L): ⌘Enter a task added, its
// spec a file, a reviewer drawn from it as a file; a message naming a task added to its spec; Enter a task started;
// a task's ⋯ menu; a backlog task started by writing to its manager; reviewers' review going back to the manager
// until it's out of rounds; stop_reviews; a swarm manager's agent, a tab the user writes to; a pull request made and merged
// by the manager (its tests first); a spec edited on disk, its manager told; an approval on its tool call; deleting a task.
// Usage: node e2e/board.js (after a build)
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DEFAULT_SETTINGS } = require("../dist/shared/model.js");

const APP = path.join(__dirname, "..");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e", "board");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "acme");
const REMOTE = path.join(WORK, "remote.git");
const GH_LOG = path.join(WORK, "gh.log");
const FOLDER = path.join(DATA, "projects", "p-acme");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(150);
  }
  return got;
}

// ---- a repo: lint passes, unit tests pass once fixed.txt is there, end-to-end passes; a local remote; a fake gh
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "Ada Lovelace", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada Lovelace", GIT_COMMITTER_EMAIL: "ada@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
/** A computed colour's red, green and blue, 0-255, written as rgb() or as color(srgb …). */
const rgbOf = (css) => {
  const rgb = /rgba?\((\d+), (\d+), (\d+)/.exec(css);
  if (rgb) return rgb.slice(1, 4).map(Number);
  const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(css);
  return srgb ? srgb.slice(1, 4).map((v) => Math.round(Number(v) * 255)) : [0, 0, 0];
};
/** The branch a worktree's on; "" while it isn't there yet. */
const branchAt = (cwd) => (fs.existsSync(path.join(cwd, ".git")) ? git(cwd, "rev-parse", "--abbrev-ref", "HEAD").trim() : "");
fs.writeFileSync(path.join(REPO, "README.md"), "# Acme\n");
const scripts = { lint: 'node -e "process.exit(0)"', test: "node -e \"if(!require('fs').existsSync('fixed.txt')){console.error('FAIL settings.test: expected fixed.txt');process.exit(1)}\"", e2e: "node -e \"console.log('e2e ok')\"" };
fs.writeFileSync(path.join(REPO, "package.json"), JSON.stringify({ name: "acme", scripts }, null, 2));
git(WORK, "init", "-q", "--bare", "-b", "main", REMOTE);
for (const args of [["init", "-qb", "main"], ["config", "user.name", "Ada Lovelace"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", REMOTE], ["push", "-q", "-u", "origin", "main"]]) git(REPO, ...args);
git(REPO, "remote", "set-head", "origin", "main");
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
let stdin = "";
const done = () => {
  fs.appendFileSync(${JSON.stringify(GH_LOG)}, JSON.stringify({ args, stdin }) + "\\n");
  const [cmd, sub] = args;
  if (cmd === "pr" && sub === "create") return process.stdout.write("https://github.com/acme/web/pull/7\\n");
  if (cmd === "pr" && sub === "merge" && args.includes("--auto")) { process.stderr.write("Auto merge is not allowed for this repository\\n"); process.exit(1); }
  if (cmd === "pr" && sub === "view") return process.stdout.write("OPEN\\n");
  process.stdout.write("");
};
if (args.includes("--body-file")) { process.stdin.on("data", (d) => (stdin += d)); process.stdin.on("end", done); } else done();
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-acme", name: "acme", path: REPO }]));
fs.writeFileSync(path.join(DATA, "app.json"), JSON.stringify({ model: null, autoApprove: true, theme: "system" }));
// One round for a manager to fix what its review found; pull requests merged once their tests pass.
fs.writeFileSync(path.join(DATA, "tasks.json"), JSON.stringify({ tasks: [], settings: { "p-acme": { ...DEFAULT_SETTINGS, merge: "tests", rounds: 1 } } }));

const tasksFile = () => JSON.parse(fs.readFileSync(path.join(DATA, "tasks.json"), "utf8"));
const taskNamed = (start) => tasksFile().tasks.find((t) => t.title.startsWith(start));
const specOf = (task) => fs.readFileSync(path.join(FOLDER, "tasks", task.id, "spec.md"), "utf8").trim();
const reviewersOf = (task) => (fs.existsSync(path.join(FOLDER, "tasks", task.id, "reviewers")) ? fs.readdirSync(path.join(FOLDER, "tasks", task.id, "reviewers")) : []);
const chatOf = (id) => (id && fs.existsSync(path.join(DATA, "chats", `${id}.json`)) ? JSON.parse(fs.readFileSync(path.join(DATA, "chats", `${id}.json`), "utf8")) : null);
const said = (chat) => (chat?.messages ?? []).filter((m) => m.role === "user").map((m) => m.text);
const ghCalls = () => (fs.existsSync(GH_LOG) ? fs.readFileSync(GH_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

(async () => {
  // No cloud: the board on this Mac alone (accounts.js and sharing.js test the cloud, the local one).
  const app = await electron.launch({ executablePath: require("electron"), args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA, DISPATCH_SUPABASE_URL: "" } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (err) => logs.push(`[pageerror] ${err.message}`));
  const meta = process.platform === "darwin" ? "Meta" : "Control";
  const api = (name, ...args) => page.evaluate(([n, a]) => window.dispatch.invoke(n, ...a), [name, args]);
  const menuItems = () => page.locator(".menu .menu-item").allTextContents();
  const pickMenu = (label) => page.getByRole("menuitem", { name: label, exact: true }).click();
  const closeTop = async (selector) => {
    await page.keyboard.press("Escape");
    await until(async () => (await page.locator(selector).count()) === 0);
  };

  // ---- the board, and its project's settings: tests changed in place, reviewers and skills as Markdown files
  check((await until(() => page.locator(".board-title").inputValue().catch(() => null))) === "acme", "the project's board shows");
  check((await page.locator(".router-hints").textContent()) === "↩ add and start · ⌘↩ add to backlog" && (await page.locator("kbd").count()) === 0, "its shortcuts in plain symbols, as macOS menus write them: ↩ add and start · ⌘↩ add to backlog", await page.locator(".router-hints").textContent());
  const found = await until(() => tasksFile().settings["p-acme"]?.detected && tasksFile().settings["p-acme"].tests);
  check(JSON.stringify(found.map((t) => [t.name, t.command])) === JSON.stringify([["Lint", "npm run lint"], ["Unit tests", "npm run test"], ["End-to-end tests", "npm run e2e"]]), "its tests found in its package.json", found);
  await page.locator(".project-more").click();
  check(JSON.stringify(await menuItems()) === JSON.stringify(["Settings…", "Remove from Dispatch"]), "its ⋯ is a menu: Settings…, Remove from Dispatch");
  await pickMenu("Settings…");
  await page.waitForSelector(".modal.project-settings");
  const settingsTab = (label) => page.locator(".project-settings .side-tabs .side-tab", { hasText: label }).click();
  const tabNames = await page.locator(".project-settings .side-tabs .side-tab").allTextContents();
  const testsAbout = await page.locator(".project-settings .section[data-kind=tests] .section-about").textContent();
  check(JSON.stringify(tabNames) === JSON.stringify(["Tests", "Reviewers", "Skills", "Pull requests"]) && testsAbout?.startsWith("The swarm manager runs these to check the work"), "Settings: a tab down the side per kind of thing, each with a line on what it holds", { tabNames, testsAbout });
  // Text selects as on any page (a description, triple-clicked); what's pressed doesn't (a side tab).
  await page.locator(".project-settings .section[data-kind=tests] .section-about").click({ clickCount: 3 });
  const picked = await page.evaluate(() => String(window.getSelection()));
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await settingsTab("Tests");
  await page.locator(".project-settings .side-tab", { hasText: "Tests" }).click({ clickCount: 3 });
  const onTab = await page.evaluate(() => String(window.getSelection()));
  check(picked.includes("The swarm manager runs these") && onTab === "", "text can be selected, a tab's description by a triple click; a button's label can't", { picked, onTab });
  check((await page.locator(".project-settings .test-row").count()) === 3, "Settings: its tests, a row each");
  await page.locator(".project-settings .test-row").nth(2).locator(".test-name").fill("E2E");
  await page.locator(".project-settings .test-row").nth(2).locator(".test-name").blur();
  check(!!(await until(() => tasksFile().settings["p-acme"].tests[2]?.name === "E2E")), "a test renamed in place, saved as it's left");
  // A Markdown file's title is an input when it's the file's own (reviewers, skills), else text (spec.md).
  const titles = (kind) => page.locator(`.project-settings .section[data-kind=${kind}] .md-title`).evaluateAll((els) => els.map((e) => ("value" in e ? e.value : e.textContent)));
  await settingsTab("Skills");
  check(JSON.stringify(await titles("skill")) === JSON.stringify(["How the swarm manager works"]), "Skills: the built-in one, a Markdown file", await titles("skill"));
  check(fs.existsSync(path.join(FOLDER, "skills", "how-the-swarm-manager-works.md")), "on disk, in the project's folder");
  const skill = page.locator(".project-settings .section[data-kind=skill] .md-file").first();
  check(await until(async () => (await skill.locator(".open-in .open-in-app img").count()) === 1), "each file has its open button: the icon of the app it opens in");
  await skill.locator(".open-in-more").click();
  const apps = await menuItems();
  check(apps.at(-1) === "Finder", "its arrow lists the apps it opens in, Finder last", apps);
  await pickMenu("Finder");
  check(!!(await until(async () => (await api("appSettings")).editor === "finder")), "the app picked is where files open from then on");
  check(!!(await until(async () => (await skill.locator(".open-in-app").getAttribute("aria-label")) === "Show in Finder")), "and its button says so");
  const [editor] = apps;
  await skill.locator(".open-in-more").click();
  await pickMenu(editor);
  check(!!(await until(async () => (await skill.locator(".open-in-app").getAttribute("aria-label")) === (editor === "Finder" ? "Show in Finder" : `Open in ${editor}`))), `picked again: ${editor}`);
  await settingsTab("Reviewers");
  const reviewerList = page.locator(".project-settings .section[data-kind=reviewer]");
  check((await reviewerList.locator(".row.faint").textContent()) === "None yet", "Reviewers: none yet");
  await reviewerList.locator(".section-add").click();
  check(await until(() => fs.existsSync(path.join(FOLDER, "reviewers", "new-reviewer.md"))), "Add reviewer: a new file from a template, and only that");
  check(await until(async () => (await titles("reviewer")).includes("New reviewer")), "listed by its heading");
  await reviewerList.locator(".md-title").fill("Mentions Appearance");
  await reviewerList.locator(".md-title").press("Enter");
  const renamed = path.join(FOLDER, "reviewers", "mentions-appearance.md");
  check(await until(() => fs.existsSync(renamed) && !fs.existsSync(path.join(FOLDER, "reviewers", "new-reviewer.md"))), "its title edited where it is: its file renamed to match");
  check(fs.readFileSync(renamed, "utf8").startsWith("# Mentions Appearance\n"), "and its heading changed", fs.readFileSync(renamed, "utf8"));
  fs.writeFileSync(renamed, '# Says Appearance\n\nThe changes include "Appearance".\n');
  check(await until(async () => (await titles("reviewer")).includes("Says Appearance")), "edited outside the app, the list follows");
  await reviewerList.locator(".md-file").hover();
  await reviewerList.locator(".md-file .row-more").click();
  check(JSON.stringify(await menuItems()) === JSON.stringify(["Delete…"]), "its ⋯: Delete…", await menuItems());
  await pickMenu("Delete…");
  await page.waitForSelector(".modal.confirm");
  const trashed = await page.locator(".modal.confirm .muted").textContent();
  await page.locator(".modal.confirm .button.danger").click();
  check(await until(() => !fs.existsSync(renamed)) && trashed === "The reviewer and its instructions will be moved to the Trash.", "deleted, once confirmed: The reviewer and its instructions will be moved to the Trash.", trashed);
  await settingsTab("Tests");
  check((await page.locator(".project-settings .section[data-kind=tests] .row-more").count()) === 3, "each test has its ⋯, as each file does");
  await page.locator(".project-settings .section[data-kind=tests] .row-more").first().click();
  const testMenu = await menuItems();
  await pickMenu("Delete…");
  const testGoes = await page.locator(".modal.confirm .muted").textContent();
  await page.locator(".modal.confirm button", { hasText: "Cancel" }).click();
  check(JSON.stringify(testMenu) === JSON.stringify(["Delete…"]) && testGoes === "The test will be deleted." && (await page.locator(".project-settings .test-row").count()) === 3, "a test's ⋯: Delete…, asked first: The test will be deleted.", { testMenu, testGoes });
  await settingsTab("Pull requests");
  check((await page.locator(".project-settings .section select").inputValue()) === "tests", "Pull requests: how they merge, a plain select");
  await closeTop(".modal.project-settings");

  // ---- the box at the bottom (⌘L): ⌘Enter adds a task; a message naming a task adds to its spec; Enter adds one and starts it
  const box = page.locator(".router-box textarea");
  await page.locator(".board").click({ position: { x: 600, y: 400 } });
  await page.keyboard.press(`${meta}+l`);
  check(await until(() => page.evaluate(() => !!document.activeElement?.closest(".router-box"))), "⌘L goes to the box");
  await box.fill('Add a "dark mode" toggle to settings: urgent\nIt must survive a reload');
  await box.press(`${meta}+Enter`);
  const dark = await until(() => taskNamed("Add a"));
  check(dark?.title === 'Add a "dark mode" toggle to settings' && dark.importance === 0 && dark.manager === null && dark.agents.length === 0, "⌘Enter: a task added, not started; urgent", dark);
  check(dark && specOf(dark) === 'Add a "dark mode" toggle to settings: urgent\nIt must survive a reload', "its spec: spec.md, the whole message");
  check(dark && reviewersOf(dark).length === 0, "no reviewers drafted by the box: the manager adds them", dark && reviewersOf(dark));
  check((await page.locator(".router-results").count()) === 0, "and no list of what the box did: the row's there");
  await box.fill('For "dark mode toggle": put it under Appearance');
  await box.press(`${meta}+Enter`);
  check(!!(await until(() => specOf(taskNamed("Add a")).endsWith("It must survive a reload\n\n--\n\nfollowups:\n\nput it under Appearance"))), "a message naming a task is added to its spec.md, as a follow-up: under -- and followups:", specOf(taskNamed("Add a")));
  const boxModel = page.locator(".router-box .model-select");
  await boxModel.click();
  const boxKept = await page.evaluate(() => document.activeElement?.classList.contains("model-select") ?? false);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await boxModel.selectOption("mock:mock-2");
  check(boxKept && !!(await until(async () => (await api("appSettings")).model === "mock:mock-2")), "the box's model menu, which stays open when clicked: the model new tasks start on, Settings' too");
  await box.fill("Write the changelog");
  await box.press("Enter");
  check(!!(await until(() => taskNamed("Write the changelog")?.manager)), "Enter: a task added and started");
  check(chatOf(taskNamed("Write the changelog").manager)?.model === "mock:mock-2", "its manager on the box's model", chatOf(taskNamed("Write the changelog").manager)?.model);
  await boxModel.selectOption("mock:mock");
  await until(async () => (await api("appSettings")).model === "mock:mock");

  // ---- a row's ⋯ is a menu; a backlog task, opened: its spec, and writing to its manager starts it
  const row = page.locator(".task-row", { hasText: "Add a" });
  check((await row.locator(".row-start").count()) === 0, "no ▶ on a row");
  await row.hover();
  await row.locator(".row-more").click();
  check(JSON.stringify(await menuItems()) === JSON.stringify(["Delete…"]), "a row's ⋯: Delete…, and nothing else", await menuItems());
  // The pointer on the menu, off the row: the row stays marked and its ⋯ pressed, darker, while the menu's open.
  await page.getByRole("menuitem", { name: "Delete…" }).hover();
  const marked = await row.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el.querySelector(".row-more")).backgroundColor]);
  check(!marked.includes("rgba(0, 0, 0, 0)") && marked[0] !== marked[1], "its menu open, the row stays marked, its ⋯ pressed", marked);
  await pickMenu("Delete…");
  await page.waitForSelector(".modal.confirm");
  check((await page.locator(".task").count()) === 0, "a menu's click is its own: Delete… asks, and the row beneath doesn't open its task too");
  await page.locator(".modal.confirm .button.danger").hover();
  const hovered = await page.locator(".modal.confirm .button.danger").evaluate((el) => getComputedStyle(el).backgroundColor);
  const [red, green] = rgbOf(hovered);
  check(red > 120 && green < 80, "the Delete button, hovered: a darker red, not white", hovered);
  await page.locator(".modal.confirm button", { hasText: "Cancel" }).click();
  // A button's tooltip is its own: not shown while its menu's pointed at, nor as a pick closes the menu and gives the
  // button back its focus; one Escape closes the menu. A person's button stays pressed, darker, while its menu's open.
  const importance = row.locator('.icon-button[aria-label^="Importance"]');
  await importance.click();
  await page.getByRole("menuitem", { name: "High", exact: true }).hover();
  await sleep(700);
  const tipsOverMenu = await page.locator(".tip").count();
  const importanceOpen = await importance.evaluate((el) => [el.getAttribute("data-state"), getComputedStyle(el).backgroundColor, getComputedStyle(el.closest(".task-row")).backgroundColor]);
  check(importanceOpen[0] === "open" && !importanceOpen.includes("rgba(0, 0, 0, 0)"), "its importance menu open, the button stays pressed and the row marked", importanceOpen);
  await page.keyboard.press("Escape");
  const closedAtOnce = (await until(async () => (await page.locator(".menu").count()) === 0, 1000)) === true;
  await importance.click();
  await pickMenu("Medium");
  await sleep(700);
  const tipsAfterPick = await page.locator(".tip").count();
  check(tipsOverMenu === 0 && closedAtOnce && tipsAfterPick === 0, "a menu button's tooltip doesn't show over its menu, nor once a pick closes it; one Escape closes the menu", { tipsOverMenu, closedAtOnce, tipsAfterPick });
  const person = row.locator(".person");
  await person.hover();
  const personHovered = await person.evaluate((el) => getComputedStyle(el).backgroundColor);
  await person.click();
  const personOpen = await person.evaluate((el) => getComputedStyle(el).backgroundColor);
  await closeTop(".menu");
  check(personHovered !== "rgba(0, 0, 0, 0)" && personOpen !== "rgba(0, 0, 0, 0)" && personOpen !== personHovered, "a person's button, clicked: pressed, darker than hovered, while its menu's open", { personHovered, personOpen });
  await row.locator(".title").click();
  const backlogNote = page.locator(".task .backlog .spec-note textarea");
  check(!!(await until(async () => (await backlogNote.inputValue()).includes("put it under Appearance"))), "not started: its spec, in a note to write in");
  check((await page.locator(".task .backlog .spec-note .open-in").count()) === 1 && (await page.locator(".task .backlog .spec-note .note-head").textContent()) === "spec.md", "spec.md: its name, its open button, its text");
  check(JSON.stringify(await page.locator(".task .tabs .tab").allTextContents()) === JSON.stringify(["Swarm manager"]) && (await page.locator(".task .tabs .tab-add").count()) === 1, "its tabs, always: Swarm manager, and + for a new agent");
  await page.locator(".task .tabs .tab-add").click();
  const early = await until(() => (taskNamed("Add a")?.agents.length === 1 ? taskNamed("Add a") : null), 20000);
  const earlyAgent = early && chatOf(early.agents[0]);
  check(!!early && early.manager === null && earlyAgent?.role === "agent" && earlyAgent.messages.length === 0, "+ before it's started: an agent of its own for the user, its manager not started", early);
  check(!!earlyAgent && earlyAgent.cwd !== REPO && !!(await until(() => !["", "HEAD", "main"].includes(branchAt(earlyAgent.cwd)))), "in a worktree of its own (made behind it), on a branch of its own", earlyAgent?.cwd);
  check(await until(async () => (await page.locator(".task .tab.on").textContent()) === "Agent 1" && (await page.locator(".task .composer textarea").getAttribute("placeholder")) === "Write to Agent 1"), "its tab shown, to write to");
  check((await row.getAttribute("data-status")) === "backlog", "still in the backlog: its manager isn't started", await row.getAttribute("data-status"));
  await page.locator(".task .tabs .tab", { hasText: "Swarm manager" }).click();
  await until(async () => (await backlogNote.inputValue()).includes("put it under Appearance"));
  // Its box's model: every model of every agent signed in, by agent; picked before it's started, its manager starts on it.
  const modelSelect = page.locator(".task .composer .model-select");
  await modelSelect.click();
  const chatKept = await page.evaluate(() => document.activeElement?.classList.contains("model-select") ?? false);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  check(chatKept && (await page.locator(".task .strip .status-icon").count()) === 0, "its box's model menu stays open when clicked; no status in its top left (the board has it)");
  const offered = await modelSelect.locator("optgroup").evaluateAll((groups) => groups.map((g) => `${g.label}: ${[...g.querySelectorAll("option")].map((o) => o.textContent).join(", ")}`));
  check(JSON.stringify(offered) === JSON.stringify(["Mock: Mock, Mock 2", "Mock B: B"]), "its box's model: any model of any agent, by agent", offered);
  await modelSelect.selectOption("mock:mock-2");
  check(!!(await until(() => taskNamed("Add a")?.model === "mock:mock-2")), "picked before it's started: the model its manager will start on");
  await page.locator(".task .composer textarea").fill("Start with the toggle");
  await page.locator(".task .composer textarea").press("Enter");
  const started = await until(() => (chatOf(taskNamed("Add a")?.manager)?.messages.length ? taskNamed("Add a") : null));
  const startedOn = chatOf(started?.manager)?.messages.slice(0, 2).map((m) => m.text) ?? [];
  check(startedOn[0]?.endsWith("followups:\n\nput it under Appearance") && startedOn[1] === "Start with the toggle" && specOf(started).endsWith("followups:\n\nput it under Appearance\n\nStart with the toggle"), "writing to its manager starts it: its spec, then what was written, as two messages; spec.md has both, the second its next follow-up", startedOn);
  check(chatOf(started?.manager)?.model === "mock:mock-2", "on the model picked", chatOf(started?.manager)?.model);
  const note = page.locator(".task .messages-inner > .spec-note:first-child textarea");
  check(!!(await until(async () => (await note.inputValue()).includes("Start with the toggle"))), "started: spec.md still at the very top of its manager's tab, as it is now");
  const bubbles = await page.locator(".task .bubble").allTextContents();
  check(bubbles.length === 2 && bubbles[0].startsWith('Add a "dark mode" toggle') && bubbles[1] === "Start with the toggle", "below it, the chat: every message written to the manager, as written, the first too", bubbles);

  // ---- another agent's model, mid-chat: from its next turn, in a new session, given the chat so far
  const textOf = (m) => (m?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("");
  const firstSession = await until(() => (textOf(chatOf(started.manager)?.messages.at(-1)).includes("Done.") ? chatOf(started.manager).session : null));
  await modelSelect.selectOption("mock-b:b");
  check(!!(await until(() => chatOf(started.manager)?.model === "mock-b:b" && chatOf(started.manager)?.session === null)), "another agent's model, picked mid-chat: its session's left behind");
  await page.locator(".task .composer textarea").fill("Go on");
  await page.locator(".task .composer textarea").press("Enter");
  const handedOver = await until(() => {
    const now = chatOf(started.manager);
    const reply = textOf(now?.messages.at(-1));
    return now?.session && now.session !== firstSession && reply.includes("Done.") ? reply : null;
  });
  check(!!handedOver && handedOver.includes("Mock got: This chat went on before") && handedOver.includes("Mock got: > User: Add a") && handedOver.includes("Mock got: Go on"), "its next turn, in a new session, is given the chat so far", handedOver);

  // ---- spec.md written in where it is, a small tan note: saved once it's left (Escape, the task still open), its manager told
  const paper = await page.locator(".task .spec-note").evaluate((el) => getComputedStyle(el).backgroundColor);
  check(!["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"].includes(paper), "spec.md, a tan note", paper);
  await note.click();
  await note.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.type("\n\nKeep it small");
  await page.keyboard.press("Escape");
  check(!!(await until(() => specOf(taskNamed("Add a")).endsWith("Go on\n\nKeep it small"))) && (await page.locator(".task").count()) === 1, "written in where it is: saved once it's left (Escape), the task still open", specOf(taskNamed("Add a")));
  const toldOfNote = () => chatOf(started.manager)?.messages.some((m) => m.role === "app" && m.about === "spec" && m.text.endsWith("Keep it small"));
  check(!!(await until(toldOfNote)), "and its manager told, as of an edit in the editor");
  await closeTop(".task");

  // ---- a started task: its reviewers' review fails, goes back to its manager, then it's out of rounds
  const reviewers = [
    { name: "Dark mode", instructions: 'Check that the changes include "dark mode".' },
    { name: "Light mode", instructions: 'Check that the changes include "light mode".' },
  ];
  await api("createTask", "p-acme", { title: "Settings page", spec: "/write settings.md dark mode\n/tool run_tests {}", start: true, reviewers });
  const out = await until(() => (taskNamed("Settings page")?.review.state === "exhausted" ? taskNamed("Settings page") : null), 60000);
  check(!!out, "its reviewers found a problem, sent it back, found it again: out of rounds", taskNamed("Settings page")?.review);
  const tests = tasksFile().settings["p-acme"].tests;
  check(JSON.stringify(tests.map((t) => out?.results[t.id]?.state)) === JSON.stringify(["passed", "failed", "passed"]), "its manager ran its tests over MCP", out?.results);
  const verdicts = (out?.reviewers ?? []).map((id) => [chatOf(id)?.title, chatOf(id)?.role, out.results[id]?.state]);
  check(JSON.stringify(verdicts) === JSON.stringify([["Reviewer 1", "reviewer", "passed"], ["Reviewer 2", "reviewer", "failed"]]), "its reviewers: agents of its own, Reviewer 1 and 2, a chat each, each with its verdict", verdicts);
  const light = out?.reviewers[1];
  const told = await api("systemPrompt", light);
  check(told.includes("only reads") && told.includes("# How the swarm manager works") && told.includes("dark mode") && told.endsWith('Check that the changes include "light mode".'), "a reviewer's told every skill, the spec as it is now, then its own instructions", told);
  const lightChat = chatOf(light);
  check(lightChat?.messages.some((m) => m.role === "app" && m.text.startsWith("Round 1\n")) && lightChat.messages.flatMap((m) => m.parts ?? []).some((p) => p.name === "finish_review"), "given the work's changes in its own chat; its verdict, finish_review's", lightChat?.messages.map((m) => m.role));
  const manager = chatOf(out?.manager);
  const review = manager?.messages.find((m) => m.role === "app");
  check(!!review && review.text.startsWith("Reviewer 2 failed\n") && review.text.includes('include "light mode"'), "what it found went to its manager, its line: Reviewer 2 failed", review?.text);
  const rowOut = page.locator(".task-row", { hasText: "Settings page" });
  check((await until(() => rowOut.getAttribute("data-status").then((s) => s === "needs-you"))) && (await rowOut.locator(".why").textContent()) === "Review still failing", "on the board: Needs you, Review still failing");

  // ---- the spec edited on disk: its manager's told, with the spec as it is now
  fs.writeFileSync(path.join(FOLDER, "tasks", out.id, "spec.md"), "Make a settings page that mentions dark mode.\n");
  const toldOfEdit = () => chatOf(out.manager)?.messages.some((m) => m.role === "app" && m.about === "spec" && m.text.includes("It reads now:\n\nMake a settings page that mentions dark mode."));
  check(!!(await until(toldOfEdit, 10000)), "spec.md edited in the editor: its manager told, by the app, not as the user's message");
  await page.locator(".task-row", { hasText: "Settings page" }).locator(".title").click();
  check(await until(async () => (await page.locator(".task .app-message summary", { hasText: "You edited it" }).count()) === 1), "shown as a line: spec.md · You edited it");

  // ---- its reviewers' tabs, after its agents': orange, each with its verdict; its instructions at its top, written in where they are
  const reviewerTabs = page.locator(".task .tabs .reviewer-tab");
  check(JSON.stringify(await reviewerTabs.allTextContents()) === JSON.stringify(["Reviewer 1", "Reviewer 2"]) && (await reviewerTabs.locator(".reviewer-icon[data-verdict=passed]").count()) === 1 && (await reviewerTabs.locator(".reviewer-icon[data-verdict=failed]").count()) === 1, "its reviewers' tabs, each with its reviewer icon, which says its verdict", await reviewerTabs.allTextContents());
  const looks = await reviewerTabs.first().evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    document.body.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    return { same: getComputedStyle(el).color === muted, background: getComputedStyle(el).backgroundColor };
  });
  check(looks.same && looks.background === "rgba(0, 0, 0, 0)", "a tab like the others: no colour of its own, only its icon", looks);
  await reviewerTabs.first().locator(".tab-pick").hover();
  await page.waitForTimeout(800);
  check((await page.locator(".tip").count()) === 0, "hovered, a reviewer's tab shows no tip", await page.locator(".tip").textContent().catch(() => null));
  await reviewerTabs.nth(1).locator(".tab-pick").click();
  const brief = page.locator(".task .reviewer-note textarea");
  check(!!(await until(async () => (await brief.inputValue()) === 'Check that the changes include "light mode".')) && (await page.locator(".task .reviewer-note .note-head").textContent()) === "light-mode.md", "a reviewer's tab: its instructions on top, from its file, less the heading its tab says", await brief.inputValue());
  const hint = page.locator(".task .messages-inner > .reviewer-hint:first-child");
  check((await hint.textContent())?.trim() === "Reviewer agents run after other agents finish" && (await hint.locator("svg").count()) === 1, "above them, with the reviewer icon: Reviewer agents run after other agents finish", await hint.textContent().catch(() => null));
  await closeTop(".task");

  // ---- the manager stops its reviews
  await api("createTask", "p-acme", { title: "Stopper", spec: '/write stop.md x\n/tool stop_reviews {"reason":"Only you can settle this."}', start: true, reviewers: [{ name: "Has y", instructions: 'Check that the changes include "y".' }] });
  const stopped = await until(() => (taskNamed("Stopper")?.review.state === "stopped" ? taskNamed("Stopper") : null), 30000);
  check(stopped?.review.reason === "Only you can settle this.", "stop_reviews: its reviews stopped, with the manager's reason", taskNamed("Stopper")?.review);

  // ---- reviewers made as it starts (the project's, always) and added by its manager; they review once it's all done
  fs.mkdirSync(path.join(FOLDER, "reviewers"), { recursive: true });
  fs.writeFileSync(path.join(FOLDER, "reviewers", "project-check.md"), '# Project check\n\nCheck that the changes include "notes".\n');
  const addOne = { instructions: 'Check that the changes include "notes".' };
  const unclear = { instructions: 'The changes include "notes".' };
  await api("createTask", "p-acme", { title: "Reviewed work", spec: `/tool add_reviewer ${JSON.stringify(unclear)}\n/tool add_reviewer ${JSON.stringify(addOne)}\n/write notes.md notes`, start: true, reviewers: [] });
  const reviewed = await until(() => (taskNamed("Reviewed work")?.review.state === "passed" ? taskNamed("Reviewed work") : null), 30000);
  const theirs = (reviewed?.reviewers ?? []).map((id) => [chatOf(id)?.title, reviewed.results[id]?.state]);
  check(JSON.stringify(theirs) === JSON.stringify([["Reviewer 1", "passed"], ["Reviewer 2", "passed"]]), "its reviewers: the project's (Reviewer 1), made as it started, and one its manager added (Reviewer 2); both passed it", theirs);
  check(reviewersOf(reviewed).includes("reviewer-2.md"), "the one its manager added: instructions of the task's own, a file", reviewersOf(reviewed));
  const refused = chatOf(reviewed?.manager)?.messages.flatMap((m) => m.parts ?? []).find((p) => p.name === "add_reviewer");
  check(refused?.state === "failed" && refused.output.includes("Check that"), "a reviewer's instructions start with “Check that …”, else it's refused", refused?.output);
  fs.rmSync(path.join(FOLDER, "reviewers", "project-check.md"));
  await page.locator(".task-row", { hasText: "Reviewed work" }).locator(".title").click();
  await page.locator(".task .tool summary", { hasText: "Added a reviewer" }).locator(".open-agent").click();
  check(await until(async () => (await page.locator(".task .tab.on.reviewer-tab").textContent()) === "Reviewer 2"), "Added a reviewer, in its manager's chat: Open its chat, its tab");
  // Deleting a reviewer asks first, saying what goes: its instructions too, unless they're the project's.
  const confirmText = async (tab) => {
    await tab.hover();
    await tab.locator(".tab-close").click();
    const text = await page.locator(".modal.confirm .muted").textContent();
    await page.locator(".modal.confirm button", { hasText: "Cancel" }).click();
    return text;
  };
  const goes = await confirmText(page.locator(".task .reviewer-tab", { hasText: "Reviewer 2" }));
  const stays = await confirmText(page.locator(".task .reviewer-tab", { hasText: "Reviewer 1" }));
  check(goes === "The reviewer agent and all chats and instructions will be deleted." && stays === "The reviewer agent and all chats will be deleted. Its instructions stay in the project's settings.", "deleting a reviewer asks first, saying what goes", { goes, stays });
  await closeTop(".task");

  // ---- a swarm: the manager starts an agent, a tab the user writes to; its report goes back
  const start = { prompt: "/write notes.md notes" };
  await api("createTask", "p-acme", { title: "Swarm work", spec: `/tool start_agent ${JSON.stringify(start)}\n/tool wait_for_agents {"seconds":30}`, start: true, reviewers: [] });
  const swarm = await until(() => (taskNamed("Swarm work")?.agents.length === 1 ? taskNamed("Swarm work") : null), 20000);
  const report = await until(() => chatOf(swarm.manager)?.messages.flatMap((m) => m.parts ?? []).find((p) => p.name === "wait_for_agents" && p.state === "done")?.output, 30000);
  const [, agentBranch = ""] = /Agent 1 \(branch (\S+)\) reports:/.exec(report ?? "") ?? [];
  check(!!agentBranch, "its agent's report went back to the manager, with its branch", report);
  const agentTold = await api("systemPrompt", swarm.agents[0]);
  check(agentTold.startsWith("You are an agent of a task's swarm") && agentTold.includes("# How the swarm manager works"), "an agent's told every skill too, as the manager and its reviewers are", agentTold);
  const notes = chatOf(swarm.agents[0]);
  check(!!notes && notes.cwd !== swarm.cwd && fs.existsSync(path.join(notes.cwd, "notes.md")) && !fs.existsSync(path.join(swarm.cwd, "notes.md")), "the agent worked in a worktree of its own, not the manager's", notes?.cwd);
  check(git(swarm.cwd, "rev-parse", "--verify", "--quiet", agentBranch).trim() !== "", "its branch is there for the manager to merge", agentBranch);
  await page.locator(".task-row", { hasText: "Swarm work" }).locator(".title").click();
  check(await until(async () => JSON.stringify(await page.locator(".task .tabs .tab").allTextContents()) === JSON.stringify(["Swarm manager", "Agent 1"])), "with an agent, its tabs: Swarm manager, Agent 1 (numbered, as every agent is)");
  check(await until(async () => JSON.stringify(await page.locator(".task .tool .tool-name").allTextContents()) === JSON.stringify(["Started an agent", "Waited for its agents"])), "Dispatch's tool calls, in words", await page.locator(".task .tool .tool-name").allTextContents());
  await page.locator(".task .tool summary", { hasText: "Started an agent" }).locator(".open-agent").click();
  check(await until(async () => (await page.locator(".task .tab.on").textContent()) === "Agent 1"), "Open its chat: the agent's tab");
  await page.locator(".task .composer textarea").fill("Also list the open questions");
  await page.locator(".task .composer textarea").press("Enter");
  check(await until(() => said(chatOf(swarm.agents[0])).includes("Also list the open questions")), "the user writes to the agent, in its own chat");

  // ---- typing where nothing takes it goes to the box in view, here the shown tab's; not while a dialog's open
  const blur = () => page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await blur();
  await page.keyboard.type("Keep going");
  const composer = page.locator(".task .composer textarea");
  check((await composer.inputValue()) === "Keep going" && (await page.evaluate(() => document.activeElement?.matches(".task .composer textarea") ?? false)), "typing anywhere goes to the shown tab's box", await composer.inputValue());
  await page.locator(".task .strip button", { hasText: "Changes" }).click();
  await page.waitForSelector(".modal.changes");
  await page.keyboard.type("zz");
  check((await composer.inputValue()) === "Keep going", "but not while a dialog's open", await composer.inputValue());
  await page.keyboard.press("Escape");
  await composer.fill("");

  // ---- ⌘T: its tab at once, its box ready to type in, while its worktree's still being made (slowed here by a hook)
  const slow = path.join(REPO, ".git", "hooks", "post-checkout");
  fs.writeFileSync(slow, "#!/bin/sh\nsleep 4\n", { mode: 0o755 });
  const pressed = Date.now();
  await page.keyboard.press(`${meta}+t`);
  const shownAfter = (await until(async () => (await page.locator(".task .tab.on").textContent()) === "Agent 2")) ? Date.now() - pressed : null;
  const second = taskNamed("Swarm work")?.agents[1];
  check(!!second && shownAfter !== null && shownAfter < 1500, "⌘T: a new agent's tab, at once, the next number: Agent 2", shownAfter);
  check(await page.evaluate(() => document.activeElement?.matches(".task .composer textarea") ?? false), "its box ready to type in");
  await page.keyboard.type("/write mine.txt mine");
  await page.keyboard.press("Enter");
  check(await until(() => said(chatOf(second)).includes("/write mine.txt mine"), 1000), "what's written is in its chat at once");
  const wrote = await until(() => !!second && fs.existsSync(path.join(chatOf(second).cwd, "mine.txt")), 20000);
  check(wrote && Date.now() - pressed > 4000 && chatOf(second).cwd !== swarm.cwd, "it starts once its worktree's made, a worktree of its own", second && chatOf(second)?.cwd);
  fs.rmSync(slow);

  // ---- × on an agent's tab, on hover: asks first (Cancel keeps it); Delete: its chat, worktree and branch gone, the tab before it shown
  check((await page.locator(".task .tabs .tab").first().locator(".tab-close").count()) === 0, "the swarm manager's tab has no ×");
  const doomed = chatOf(second);
  const doomedBranch = branchAt(doomed.cwd);
  await page.mouse.move(5, 5);
  const hidden = !(await page.locator(".task .tab.on .tab-close").isVisible());
  await page.locator(".task .tab.on").hover();
  check(hidden && (await page.locator(".task .tab.on .tab-close").isVisible()), "an agent's tab shows its × on hover, and only then");
  await page.locator(".task .tab.on .tab-close").click();
  const asked = await page.locator(".modal.confirm .modal-title").textContent();
  const agentGoes = await page.locator(".modal.confirm .muted").textContent();
  await page.locator(".modal.confirm button", { hasText: "Cancel" }).click();
  check(asked === "Delete “Agent 2”?" && agentGoes === "The agent and all chats, worktrees and branches will be deleted." && taskNamed("Swarm work")?.agents.length === 2, "its ×: asks first (The agent and all chats, worktrees and branches will be deleted.); Cancel keeps it", { asked, agentGoes });
  await page.locator(".task .tab.on").hover();
  await page.locator(".task .tab.on .tab-close").click();
  await page.locator(".modal.confirm button", { hasText: "Delete" }).click();
  const kept = await until(() => (taskNamed("Swarm work")?.agents.length === 1 ? taskNamed("Swarm work") : null));
  const gone = await until(() => !chatOf(second) && !fs.existsSync(doomed.cwd) && !git(REPO, "branch", "--list", doomedBranch).trim());
  check(kept?.agents[0] === swarm.agents[0] && gone, "Delete: its chat, its worktree and its branch gone", { cwd: doomed.cwd, branch: doomedBranch });
  check(await until(async () => JSON.stringify(await page.locator(".task .tabs .tab").allTextContents()) === JSON.stringify(["Swarm manager", "Agent 1"]) && (await page.locator(".task .tab.on").textContent()) === "Agent 1"), "its tab gone, the one before it shown");
  await closeTop(".task");
  await blur();
  await page.keyboard.type("Fix the");
  check((await page.locator(".router-box textarea").inputValue()) === "Fix the", "on the board, typing anywhere goes to its box", await page.locator(".router-box textarea").inputValue());
  await page.locator(".router-box textarea").fill("");

  // ---- a pull request, made by the manager: its tests first (failing, it's not made), then made, pushed and merged
  const pr = JSON.stringify({ title: "Fix the tests", body: "## Tests\nAll pass." });
  await api("createTask", "p-acme", { title: "Fix the tests", spec: `/tool create_pr ${pr}\n/write fixed.txt ok\n/tool create_pr ${pr}`, start: true, reviewers: [] });
  const made = await until(() => (taskNamed("Fix the tests")?.done ? taskNamed("Fix the tests") : null), 40000);
  const prCalls = () => chatOf(made?.manager)?.messages.flatMap((m) => m.parts ?? []).filter((p) => p.name === "create_pr") ?? [];
  // Done once it's merged; the tool call's output reaches its chat a moment later.
  await until(() => prCalls()[1]?.output);
  const calls = prCalls();
  check(calls[0]?.output.startsWith("Not made: a test failed"), "create_pr runs its tests first: one failed, it's not made", calls[0]?.output);
  check(made?.pr.state === "open" && made.pr.number === 7 && calls[1]?.output.startsWith("Opened #7") && calls[1].output.endsWith("Merged."), "then made: #7, and merged (its tests passed)", calls[1]?.output);
  const branch = git(made.cwd, "rev-parse", "--abbrev-ref", "HEAD").trim();
  check(git(REMOTE, "branch", "--list", branch).includes(branch) && git(made.cwd, "status", "--porcelain").trim() === "", "committed, and pushed to origin", branch);
  const create = ghCalls().find((c) => c.args[0] === "pr" && c.args[1] === "create");
  check(create?.args[create.args.indexOf("--base") + 1] === "main" && create.stdin === "## Tests\nAll pass.", "gh pr create, into main, with the manager's description", create);

  // ---- an approval, on its tool call; the changes; the system prompt
  const settingsTask = taskNamed("Settings page");
  const prompt = await api("systemPrompt", settingsTask.manager);
  check(prompt.includes("create_pr") && prompt.includes("Work through the spec in order") && prompt.includes("npm run e2e"), "its manager's system prompt: its tools, its skills, its tests", prompt.slice(-600));
  await page.locator(".task-row", { hasText: "Settings page" }).locator(".title").click();
  await api("saveAppSettings", { autoApprove: false });
  await until(async () => !(await api("live")).replying.includes(settingsTask.manager), 20000);
  await page.locator(".task .composer textarea").fill("/bash echo ok > approved.txt");
  await page.locator(".task .composer textarea").press("Enter");
  check(await until(async () => (await page.locator(".task .tool .request.approval").count()) === 1, 20000), "a command asks first, on its own line in the chat");
  await page.locator(".task .tool .request.approval .button.primary").click();
  check(await until(() => fs.existsSync(path.join(settingsTask.cwd, "approved.txt"))), "allowed, it ran in the task's worktree");
  await api("saveAppSettings", { autoApprove: true });
  await page.locator(".task .strip .button", { hasText: "Changes" }).click();
  check(await until(async () => ((await page.locator(".modal.changes .diff").textContent()) ?? "").includes("approved.txt")), "its changes: what its worktree changed");
  await closeTop(".modal.changes");
  check((await page.locator(".task .strip .open-in").count()) === 1, "started: its worktree's open button, in its strip");
  await page.locator(".task .strip-more").click();
  check(JSON.stringify(await menuItems()) === JSON.stringify(["Delete…"]), "its own ⋯: the same, Delete… alone", await menuItems());
  await page.keyboard.press("Escape");
  await closeTop(".task");

  // ---- the app's settings: plain controls, the model named
  await page.locator(".sidebar-row", { hasText: "Settings" }).click();
  await page.waitForSelector(".modal.app-settings");
  check(await until(async () => (await page.locator(".app-settings select").first().locator("option").allTextContents()).includes("Mock")), "the model for new tasks, a plain select", await page.locator(".app-settings select").first().locator("option").allTextContents());
  check((await page.locator(".app-settings .segmented").count()) === 0 && (await page.locator(".app-settings p").count()) === 0, "no custom toggles, no paragraphs");
  await closeTop(".modal.app-settings");

  // ---- deleting a task: from its row's right-click menu, asked first; its chats, worktree and folder go with it
  const stopper = taskNamed("Stopper");
  await page.locator(".task-row", { hasText: "Stopper" }).click({ button: "right" });
  await pickMenu("Delete…");
  const taskGoes = await page.locator(".modal.confirm .muted").textContent();
  check(taskGoes === "The task and all its agents, chats, worktrees, branches and spec will be deleted.", "deleting a task asks first: The task and all its agents, chats, worktrees, branches and spec will be deleted.", taskGoes);
  await page.locator(".modal.confirm .button.danger").click();
  check(await until(() => !taskNamed("Stopper") && !chatOf(stopper.manager) && !fs.existsSync(stopper.cwd) && !fs.existsSync(path.join(FOLDER, "tasks", stopper.id))), "deleted: its chat, its worktree and its folder gone");
  const agentWorktrees = taskNamed("Swarm work").agents.map((id) => chatOf(id).cwd);
  await page.locator(".task-row", { hasText: "Swarm work" }).click({ button: "right" });
  await pickMenu("Delete…");
  await page.locator(".modal.confirm .button.danger").click();
  check(await until(() => !taskNamed("Swarm work") && agentWorktrees.every((cwd) => !fs.existsSync(cwd))), "deleted with its agents' worktrees", agentWorktrees);

  check(logs.length === 0, "no console errors or warnings", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
