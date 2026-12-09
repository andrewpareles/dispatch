// Rows' ⋯ menus match their right-click menus, with every action and its key; keys choose
// entries; renaming in place a project, a task's chat (as its row's named) and a branch with no chat; the project gear;
// Continue in Dispatch from a Claude Code tab; icons in the new chat's pickers. Replies come from the mock model.
// Usage: node e2e/menus.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "menus");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop-repo");
const FRONT = path.join(WORK, "shop-front"); // branch storefront, with a commit of its own
const LOOSE = path.join(WORK, "shop-loose"); // a detached HEAD
const SPARE = path.join(WORK, "shop-spare"); // branch spare, its one chat closed
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(MAIN, "README.md"), "# Shop\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
git(MAIN, "worktree", "add", "-q", "-b", "storefront", FRONT);
fs.writeFileSync(path.join(FRONT, "front.txt"), "front\n");
git(FRONT, "add", ".");
git(FRONT, "commit", "-qm", "front");
git(MAIN, "worktree", "add", "-q", "--detach", LOOSE);
git(MAIN, "worktree", "add", "-q", "-b", "spare", SPARE);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
// Its worktrees are where Dispatch makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
fs.mkdirSync(path.join(DATA, "threads"));
const chatId = randomUUID();
const chatFile = path.join(DATA, "threads", `${chatId}.json`);
fs.writeFileSync(
  chatFile,
  JSON.stringify({ id: chatId, projectId: "p-shop", worktreePath: FRONT, worktreeLabel: "storefront", title: "Plan the store", createdAt: 1, updatedAt: 1, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 1 }] }),
);
// The spare worktree's chat, closed: no chat of the app's open there, its row is its branch's.
const spareChatFile = path.join(DATA, "threads", `${randomUUID()}.json`);
fs.writeFileSync(
  spareChatFile,
  JSON.stringify({ id: path.basename(spareChatFile, ".json"), projectId: "p-shop", worktreePath: SPARE, worktreeLabel: "spare", title: "Spare parts", createdAt: 2, updatedAt: 2, archivedAt: 3, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 2 }] }),
);
// A Claude Code chat in the same worktree as the first.
const claudeDir = path.join(HOME, ".claude", "projects", FRONT.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(claudeDir, { recursive: true });
const stamp = new Date(Date.now() - 60_000).toISOString();
fs.writeFileSync(
  path.join(claudeDir, `${randomUUID()}.jsonl`),
  [
    { type: "ai-title", aiTitle: "Style the cart" },
    { type: "user", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "user", content: "style the cart" } },
    { type: "assistant", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "assistant", content: [{ type: "text", text: "Styled." }] } },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n") + "\n",
);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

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
  app.process().stderr.on("data", (d) => /error/i.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });

  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const menu = page.getByRole("menu");
  /** The open menu's entries, each with its key after it ("Rename R"). */
  const entries = () =>
    page.getByRole("menuitem").evaluateAll((items) =>
      items.map((item) => {
        const key = item.querySelector("kbd")?.textContent;
        const label = [...item.childNodes].filter((n) => n.nodeName !== "KBD").map((n) => n.textContent).join("");
        return key ? `${label} ${key}` : label;
      }),
    );
  const closeMenu = async () => {
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  };
  const rows = async (when) => {
    if (process.env.DEBUG) console.log(`  [${when}]`, await page.locator(".tree .row .label").allTextContents());
  };
  const rightClickMenu = async (target) => {
    await target.click({ button: "right" });
    await menu.waitFor();
    return entries();
  };
  const moreMenu = async (row) => {
    await row.hover();
    await row.getByRole("button", { name: "More" }).click();
    await menu.waitFor();
    return entries();
  };
  const project = (name) => page.locator(".tree .row.depth-0", { has: page.locator(`.label:text-is("${name}")`) });
  const worktree = (label) => page.locator(".tree .row.depth-1", { has: page.locator(`.label:text-is("${label}")`) });
  const buttons = (row) => row.locator(".row-buttons button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const alert = page.getByRole("alertdialog");
  /** The sidebar row that opens the chat titled `title` (a worktree's row opens its first). */
  const chatRow = (title) => page.locator(`.tree .row[data-title="${title}"]`);

  // ---- tasks (worktrees, each row named for its chat): ⋯ instead of an archive button, the same menu as right-clicking
  await worktree("Plan the store").waitFor();
  check(same(await buttons(worktree("Plan the store")), ["More"]), "a task's hover buttons: just ⋯, no archive button", await buttons(worktree("Plan the store")));
  const frontRight = await rightClickMenu(worktree("Plan the store"));
  await closeMenu();
  const frontMore = await moreMenu(worktree("Plan the store"));
  check(
    same(frontMore, ["Open in", "Copy worktree name W", "Rename R", "Mark as unread U", "Archive A", "Delete… D"]) && same(frontMore, frontRight),
    "⋯ and right-click give the same menu: Open in, Copy worktree name, Rename, Mark as unread, Archive, Delete…, each with its key",
    { frontMore, frontRight },
  );
  const sections = await menu.evaluate((el) => [...el.children].map((c) => (c.classList.contains("menu-separator") ? "—" : c.querySelector(".label")?.textContent)));
  check(
    same(sections, ["Open in", "Copy worktree name", "—", "Rename", "Mark as unread", "—", "Archive", "Delete…"]),
    "Open in and Copy worktree name first; Rename and Mark as unread; Archive in Delete's section, just above it",
    sections,
  );
  await page.mouse.move(700, 400);
  await sleep(200);
  const kept = await worktree("Plan the store").evaluate((el) => ({ buttons: getComputedStyle(el.querySelector(".row-buttons")).visibility, background: getComputedStyle(el).backgroundColor }));
  check(kept.buttons === "visible" && kept.background !== "rgba(0, 0, 0, 0)", "while it's open, the row keeps its ⋯ and hover look", kept);
  await shot("worktree-menu");
  await closeMenu();
  check(same(await rightClickMenu(worktree("shop-loose")), ["Open in", "Copy worktree name W", "Archive A", "Delete… D"]), "a detached HEAD with no chat has no branch, nor chat, to rename", await entries());
  check((await menu.locator(".menu-separator").count()) === 1, "nor a line above Archive: only the one after Copy worktree name");
  await closeMenu();

  // ---- projects: ⋯ (everything, as right-clicking, its settings too), then +
  await project("shop").hover();
  await project("shop").getByRole("button", { name: "More" }).waitFor({ timeout: 15000 });
  await rows("hovered project");
  check(same(await buttons(project("shop")), ["More"]), "a project's buttons: just ⋯ (no gear: its settings are in ⋯; merging is a task's; clicked, it opens its Kanban)", await buttons(project("shop")));
  const shopRight = await rightClickMenu(project("shop"));
  await rows("right-clicked project");
  await closeMenu();
  await rows("closed its menu");
  const shopMore = await moreMenu(project("shop"));
  await rows("opened project ⋯");
  check(
    same(shopMore, ["Rename R", "Settings… S", "Remove…"]) && same(shopMore, shopRight),
    "its ⋯ and right-click menus: everything its buttons do, plus Rename, Settings… and Remove…",
    { shopMore, shopRight },
  );
  await shot("project-menu");
  await page.keyboard.press("s");
  await page.locator(".page.settings").waitFor();
  await rows("after s");
  check(
    (await worktree("Plan the store").count()) === 1,
    "choosing from a project's ⋯ doesn't also click the project (which would fold it)",
  );
  check((await page.locator('.settings-nav-item[data-state="active"]').textContent()) === "shop", "S chooses Settings…");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // ---- R renames in place: a project; a task's chat, as its row's named; a branch with no chat of the app's open
  await rightClickMenu(project("shop"));
  await rows("after right-click");
  await page.keyboard.press("r");
  const input = page.locator(".tree .row-input");
  await input.waitFor();
  await page.waitForFunction(() => {
    const el = document.activeElement;
    return el?.matches(".row-input") && el.selectionStart === 0 && el.selectionEnd === el.value.length;
  });
  check((await input.inputValue()) === "shop", "R renames the project in place, its name selected");
  await page.keyboard.type("Shop");
  await rows("after typing");
  await page.keyboard.press("Enter");
  await project("Shop").waitFor();
  check(readJson(path.join(DATA, "projects.json"))[0].name === "Shop", "Enter saves it");
  if (process.env.DEBUG) {
    await sleep(1000);
    console.log(await page.locator(".tree .row").evaluateAll((rows) => rows.map((r) => `${r.className}: ${r.textContent}`)));
    console.log(JSON.stringify((await page.evaluate(() => window.api.getState())).projects, null, 1));
  }

  const selected = () =>
    page.waitForFunction(() => {
      const el = document.activeElement;
      return el?.matches(".row-input") && el.selectionStart === 0 && el.selectionEnd === el.value.length;
    });
  await moreMenu(worktree("Plan the store"));
  await page.keyboard.press("r");
  await input.waitFor();
  await selected();
  check((await input.inputValue()) === "Plan the store", "on a task, R renames its chat in place, as its row's named, its name selected");
  await page.keyboard.type("Plan the shop front");
  await page.keyboard.press("Enter");
  await worktree("Plan the shop front").waitFor({ timeout: 10000 });
  check(
    readJson(chatFile).title === "Plan the shop front" && git(FRONT, "branch", "--show-current") === "storefront" && readJson(chatFile).worktreeLabel === "storefront",
    "Enter saves the chat's new name, its row named so; its branch stays as it was",
    { title: readJson(chatFile).title, branch: git(FRONT, "branch", "--show-current") },
  );
  await moreMenu(worktree("spare"));
  await page.keyboard.press("r");
  await input.waitFor();
  await selected();
  check((await input.inputValue()) === "spare", "with no chat of the app's open there, R renames its branch in place");
  await shot("renaming-branch");
  await page.keyboard.type("spare parts");
  await page.keyboard.press("Enter");
  await worktree("spare-parts").waitFor({ timeout: 10000 });
  check(
    git(SPARE, "branch", "--show-current") === "spare-parts" && git(MAIN, "branch", "--list", "spare") === "" && readJson(spareChatFile).worktreeLabel === "spare-parts",
    "the branch is renamed (spaces as -), and its chats (a closed one too) know the new name",
    { branch: git(SPARE, "branch", "--show-current"), label: readJson(spareChatFile).worktreeLabel },
  );
  await moreMenu(worktree("spare-parts"));
  await page.keyboard.press("r");
  await page.waitForFunction(() => document.activeElement?.matches(".row-input"));
  await page.keyboard.press("Escape");
  await input.waitFor({ state: "detached" });
  check(git(SPARE, "branch", "--show-current") === "spare-parts", "Escape leaves it as it was");
  await moreMenu(worktree("spare-parts"));
  await page.keyboard.press("r");
  await page.waitForFunction(() => document.activeElement?.matches(".row-input"));
  await page.keyboard.type("bad..name");
  await page.keyboard.press("Enter");
  await alert.waitFor({ timeout: 5000 });
  const refused = await alert.textContent();
  check(
    /Couldn’t rename the branch/.test(refused) && /'bad\.\.name' is not a valid branch name/.test(refused) && !/hint|fatal/.test(refused),
    "a name git won't take says why, in git's words without its hints",
    refused,
  );
  await alert.getByRole("button").first().click();
  await alert.waitFor({ state: "detached" });
  check(git(SPARE, "branch", "--show-current") === "spare-parts", "and leaves the branch");

  // ---- the worktree's row stands for its chat of the app's; Claude Code's isn't a row: a new chat there suggests going on with it
  await worktree("Plan the shop front").locator(".row-main").click();
  await chatRow("Plan the shop front").waitFor({ timeout: 10000 });
  check(
    (await chatRow("Plan the shop front").evaluate((el) => el.classList.contains("depth-1"))) && (await page.locator('.tree .row[data-chat*=":"]').count()) === 0,
    "the worktree's row is its first chat's; Claude Code's chat has no row",
  );
  // New chat opens the project's Kanban; the worktree's new chat is its box's Worktree picker away.
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "storefront", exact: true }).click();
  await page.locator(".new-chat-agent", { hasText: "Style the cart" }).click({ timeout: 10000 });
  await page.locator(".composer .file-chip").waitFor({ timeout: 10000 });
  check(
    (await page.locator(".composer .file-chip-name").textContent()) === "Style the cart.md" && ((await page.textContent('.new-chat button[aria-label="Worktree"]')) ?? "").includes("storefront"),
    "picking it there starts the new chat in its worktree with it attached",
  );

  // ---- the new chat's pickers: icons by each project and branch
  await page.click('.new-chat button[aria-label="Worktree"]');
  const branches = await page.getByRole("option").evaluateAll((els) => els.map((e) => [e.textContent, e.querySelector("svg:not(.lucide-check)")?.getAttribute("class")]));
  check(
    same(branches.map((b) => b[0]), ["shop-loose", "spare-parts", "storefront", "New worktree"]) &&
      branches.slice(0, 3).every((b) => b[1].includes("lucide-git-branch")) &&
      branches[3][1].includes("lucide-plus"),
    "each branch has the branch icon; New worktree, +",
    branches,
  );
  await shot("worktree-picker");
  await page.keyboard.press("Escape");
  await page.click('.new-chat button[aria-label="Project"]');
  const projects = await page.getByRole("option").evaluateAll((els) => els.map((e) => [e.textContent, e.querySelector("svg:not(.lucide-check)")?.getAttribute("class")]));
  check(
    same(projects.map((p) => p[0]), ["Don’t work in a project", "Choose folder…", "Shop"]) && projects[2][1].includes("lucide-package"),
    "✕ Don't work in a project on top, then Choose folder…, then each project with the project icon",
    projects,
  );
  await page.keyboard.press("Escape");

  // ---- A archives, D asks to delete
  await moreMenu(worktree("shop-loose"));
  await page.keyboard.press("d");
  await alert.waitFor({ timeout: 5000 });
  check(
    /Delete “shop-loose”\?/.test(await alert.textContent()) &&
      (await alert.locator(".alert-description").textContent()) === "Are you sure you want to delete this worktree? This is irreversible.",
    "D asks to delete it; with no branch or chats, it asks just that",
    await alert.textContent(),
  );
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  await rightClickMenu(worktree("shop-loose"));
  await page.keyboard.press("a");
  await worktree("shop-loose").waitFor({ state: "detached", timeout: 5000 });
  // The row goes at once; the file is written just after.
  let archived = false;
  for (let i = 0; i < 25 && !archived; i++) {
    archived = readJson(path.join(DATA, "sidebar.json")).archivedWorktrees.includes(LOOSE);
    if (!archived) await sleep(200);
  }
  check(archived, "A archives it");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
