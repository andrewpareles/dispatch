// Drives the built desktop app (hidden) against scratch repos and a scratch data dir: the
// sidebar's layout and its right-click menus, and each worktree's chats as
// tabs. Usage: node e2e/sidebar.js [shots-prefix]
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
const WORK = path.join(TMP, "sidebar");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: gitEnv }).trim();
function commit(cwd, file) {
  fs.writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, "add", file);
  git(cwd, "commit", "-qm", `add ${file}`);
}
function repo(name) {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-qb", "main");
  commit(dir, "README.md");
  return dir;
}
function worktree(repoDir, name, branch) {
  const dir = path.join(WORK, name);
  git(repoDir, "worktree", "add", "-q", "-b", branch, dir);
  return dir;
}
const worktreeBranches = (dir) =>
  git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("branch ")).map((l) => l.slice("branch refs/heads/".length));

// ---- scratch repos
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(BIN, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
); // no PRs, nothing reaches GitHub

const shop = repo("shop"); // two unmerged branches, one merged into main
const login = worktree(shop, "shop-login", "login-feature");
commit(login, "login.txt");
const db = worktree(shop, "shop-db", "db-refactor");
commit(db, "db.txt");
const DOCS = "docs-update-for-the-new-checkout-and-login-flow";
// Its chat's name, which its row shows: long enough to be cut off.
const DOCS_TASK = "Update the docs for the new checkout and login flow, page by page";
const docs = worktree(shop, "shop-docs", DOCS);
commit(docs, "docs.txt");
git(shop, "merge", "-q", "--ff-only", DOCS);
fs.writeFileSync(path.join(docs, "notes.txt"), "a\nb\nc\n"); // 3 untracked lines
fs.writeFileSync(path.join(docs, "docs.txt"), "rewritten\n"); // and a changed one

// The store's chats, in a worktree with nothing of its own yet.
const front = worktree(shop, "shop-front", "storefront");

const blog = repo("blog"); // one other branch is merged, another has nothing of its own
const blogDone = worktree(blog, "blog-done", "done-work");
commit(blogDone, "done.txt");
git(blog, "merge", "-q", "--ff-only", "done-work");
const blogPosts = worktree(blog, "blog-posts", "posts");

// For a new project's folder: a repository, and a folder that isn't one.
const plain = path.join(WORK, "plain");
fs.mkdirSync(plain, { recursive: true });

// ---- scratch data dir
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
// Its worktrees are where Dispatch makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
fs.writeFileSync(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-shop", name: "shop", path: shop }, // added first, so first in the sidebar: new projects go under
    { id: "p-blog", name: "blog", path: blog },
    { id: "p-notes", name: "notes" }, // from before projects had folders: none, so its chats are rows of their own under it
  ]),
);
// A key for the mock model (--mock-ai stores keys unencrypted), so chats get replies.
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const ids = {};
function thread(worktreePath, worktreeLabel, title, createdAt, extra = {}) {
  const id = randomUUID();
  ids[title] = id;
  const messages = [{ id: randomUUID(), role: "user", text: title, createdAt }];
  const t = { id, projectId: "p-shop", worktreePath, worktreeLabel, title, createdAt, updatedAt: createdAt, messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(t));
}
thread(login, "login-feature", "Add login", 1000);
thread(login, "login-feature", "Fix login bug", 2000);
thread(login, "login-feature", "Old idea", 1500, { archivedAt: 3000 });
thread(db, "db-refactor", "Refactor the DB", 1200);
thread(front, "storefront", "Plan the shop", 900);
thread(front, "storefront", "Pick a theme", 910);
thread(front, "storefront", "Set up payments", 920);
thread(docs, DOCS, DOCS_TASK, 800);
thread(blogPosts, "posts", "Blog chat", 950, { projectId: "p-blog" });
thread(null, "", "Jot down ideas", 960, { projectId: "p-notes" });
thread(null, "", "Outline a talk", 970, { projectId: "p-notes" });
thread(null, "", "Draft a post", 980, { projectId: "p-notes" });
const threadFile = (title) => path.join(DATA, "threads", `${ids[title]}.json`);
const savedThreads = () =>
  fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));

// Worktrees in sidebar order (main, then by name); chats in the order they started; closed ones left out.

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
    timeout: 30000,
  });
  const errors = [];
  app.process().stderr.on("data", (d) => errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");

  const exact = (text) => new RegExp(`^${text}$`);
  /** The open menu's entries, each with its key after it ("Rename R"). */
  const menuEntries = () =>
    page.getByRole("menuitem").evaluateAll((items) =>
      items.map((item) => {
        const key = item.querySelector("kbd")?.textContent;
        const label = [...item.childNodes].filter((n) => n.nodeName !== "KBD").map((n) => n.textContent).join("");
        return key ? `${label} ${key}` : label;
      }),
    );
  /** Archive, from the row's ⋯ menu. */
  const archive = async (row) => {
    await row.hover();
    await row.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
  };
  const projectRow = (name) => page.locator(".row.depth-0", { has: page.locator(".label", { hasText: exact(name) }) });
  /** A task's row (its worktree's), by its name: its chat's, or with none yet, its branch's. */
  const worktreeRow = (label) => page.locator(".row.depth-1", { has: page.locator(".label", { hasText: label }) });
  /** The row that opens the chat titled `title`: a task's, for its first chat, or a chat's of its own (one with no folder). */
  const tab = (title) => page.locator(`.tree .row[data-title="${title}"]`);
  /** Waits up to 3s for something the main process saves. */
  const savedSoon = async (test) => {
    for (let i = 0; i < 30; i++) {
      if (test()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  /** The shown place's chats' rows, in order, the shown one starred. */
  const tabs = () =>
    page.evaluate(() =>
      [...(document.querySelector(".tree .row.selected")?.closest(".group")?.querySelectorAll(".row[data-title]") ?? [])].map((r) => `${r.dataset.title}${r.classList.contains("selected") ? " *" : ""}`),
    );
  const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; });
  const visibility = (loc) => loc.evaluate((el) => getComputedStyle(el).visibility);
  const shot = async (name, rect) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }, rect) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect)).toPNG().toString("base64"), rect);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}`), Buffer.from(png, "base64"));
  };
  const shopRow = projectRow("shop");
  const blogRow = projectRow("blog");
  const longRow = worktreeRow(/^Update the docs/);

  // ---- status: what a worktree's pull request needs next, on worktree rows only; nothing once merged
  await worktreeRow(/^Add login$/).locator(".pr-action").waitFor({ timeout: 15000 });
  const next = await worktreeRow(/^Add login$/)
    .locator(".pr-action")
    .evaluate((el) => ({ kind: el.dataset.kind, icon: el.querySelector("svg").getAttribute("class"), color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor, label: el.getAttribute("aria-label") }));
  check(
    next.kind === "create" && next.icon.includes("lucide-git-pull-request-arrow") && next.color === "rgb(26, 127, 55)" && next.background === "rgba(0, 0, 0, 0)" && next.label === "Create PR",
    "a branch not yet merged shows what's next, Create PR: its icon, in green, on no background",
    next,
  );
  check((await worktreeRow(/^done-work$/).locator(".pr-action, .line-counts").count()) === 0, "a merged one shows nothing");
  await page.mouse.move(700, 400);
  await shot("preview-sidebar.png", { x: 0, y: 40, width: 290, height: 470 });
  await longRow.locator(".line-counts").waitFor();
  check(
    (await longRow.locator(".line-counts").textContent()) === "+4−1" && (await longRow.locator(".pr-action").count()) === 0,
    "a worktree with uncommitted lines shows only those, not what its pull request needs",
    await longRow.locator(".line-counts").textContent(),
  );
  check((await worktreeRow(/^Add login$/).locator(".line-counts").count()) === 0, "one without shows only what's next");
  check((await page.locator(".row.depth-0 :is(.line-counts, .pr-action)").count()) === 0, "project rows show neither");

  // ---- a place's row is one line, like any other: its name, and what's after it on that line
  const places = await page.locator(".tree .row.depth-1").evaluateAll((els) => els.map((el) => ({ label: el.querySelector(".label").textContent, height: Math.round(el.getBoundingClientRect().height) })));
  check(places.length > 0 && places.every((p) => p.height === 28), "each worktree's row is one line, 28px tall", places);

  // ---- with more rows than fit, the list fades out at an edge with more past it, and is sharp at an end it's scrolled to
  // Made short, so its rows don't fit.
  await page.locator(".tree").evaluate((el) => (el.style.flex = "0 0 120px"));
  const fadesAt = (where) =>
    page.locator(".tree").evaluate(async (el, where) => {
      el.scrollTop = where === "top" ? 0 : where === "end" ? el.scrollHeight : (el.scrollHeight - el.clientHeight) / 2;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const style = getComputedStyle(el);
      return { start: style.getPropertyValue("--fade-start"), end: style.getPropertyValue("--fade-end"), scrolls: el.scrollHeight > el.clientHeight };
    }, where);
  const fades = { top: await fadesAt("top"), between: await fadesAt("between"), end: await fadesAt("end") };
  check(
    fades.top.scrolls && [fades.top.start, fades.top.end, fades.between.start, fades.between.end, fades.end.start, fades.end.end].join() === "0px,24px,24px,24px,24px,0px",
    "scrolled to the top, it fades at the bottom only; between, at both; at the end, at the top only",
    fades,
  );
  // Tall again while scrolled to its end, so nothing's past either edge: sharp at both, not keeping the fade it had at the top.
  const fitted = await page.locator(".tree").evaluate(async (el) => {
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    el.scrollTop = el.scrollHeight;
    await frames();
    el.style.flex = "";
    await frames();
    const style = getComputedStyle(el);
    return { start: style.getPropertyValue("--fade-start"), end: style.getPropertyValue("--fade-end"), scrolls: el.scrollHeight > el.clientHeight };
  });
  check(!fitted.scrolls && fitted.start === "0px" && fitted.end === "0px", "made tall enough to fit while scrolled to its end, it's sharp at both edges, its top no longer faded", fitted);

  // ---- flat tree of tasks: no indent per level; projects are small headings with the caret after the name
  const left = async (loc) => Math.round((await box(loc)).left);
  const edges = [await left(shopRow.locator(".label")), await left(worktreeRow(/^Refactor the DB$/).locator(".row-main > .row-dot"))];
  check(edges[0] === edges[1], "project names and tasks' icons' places start at the same edge", edges);
  const icons = await page.evaluate(() => ({
    chats: document.querySelectorAll(".tree .lucide-message-square").length,
    tasks: [...document.querySelectorAll(".tree .row.depth-1 .row-main")].map((m) => m.firstElementChild?.getAttribute("class")),
    agents: [...document.querySelectorAll(".tree .row.depth-2 .row-main")].map((m) => m.firstElementChild?.getAttribute("class")),
  }));
  check(
    icons.chats === 0 && icons.tasks.length === 9 && icons.tasks.every((c) => c === "row-dot") && icons.agents.length === 0,
    "no row has a chat's icon: a task's (or a chat's with no folder) keeps its place, for its state's dot; its agents have no rows",
    icons,
  );
  check(
    JSON.stringify(await page.locator(".tree .row.depth-1 .label").allTextContents()) ===
      JSON.stringify(["Refactor the DB", DOCS_TASK, "Add login", "Plan the shop", "done-work", "Blog chat", "Jot down ideas", "Outline a talk", "Draft a post"]),
    "a row per task, named for its chat (one with none yet, for its branch), not each repository's own checkout (main); in a project with no folder, a row per chat",
    await page.locator(".tree .row.depth-1 .label").allTextContents(),
  );
  const underWorktrees = await page.locator(".tree .row.depth-2[data-chat]").evaluateAll((els) => els.map((el) => el.dataset.title));
  check(
    JSON.stringify(underWorktrees) === JSON.stringify([]),
    "a task's row stands for its first chat; its agents (its other open chats, here) have no rows of their own",
    underWorktrees,
  );
  const heading = await shopRow.locator(".label").evaluate((el) => ({
    size: getComputedStyle(el).fontSize,
    weight: getComputedStyle(el).fontWeight,
    // Its caret, a button right after its name: after the row's main part, which ends at the name.
    caretAfter: !el.nextElementSibling && !!el.parentElement.nextElementSibling?.matches(".row-caret") && !!el.parentElement.nextElementSibling.querySelector(".caret"),
  }));
  check(heading.size === "12px" && heading.weight === "500" && heading.caretAfter, "project names are small, with the caret after them", heading);
  await worktreeRow(/^Add login$/).hover();
  await page.waitForTimeout(200);
  await shot("sidebar.png", { x: 0, y: 40, width: 290, height: 470 });

  // ---- line counts sit at the right, just left of the hover buttons; the merge state in the same place
  const rows = { project: shopRow, worktree: worktreeRow(/^Refactor the DB$/), long: longRow };
  check(await longRow.locator(".label").evaluate((el) => el.scrollWidth > el.clientWidth), "a long task name is cut off with an ellipsis");
  const counts = await box(longRow.locator(".line-counts"));
  const buttonsLeft = (await box(longRow.locator(".row-buttons"))).left;
  check(buttonsLeft - counts.right >= 0 && buttonsLeft - counts.right <= 4, "line counts sit at the right end, just left of the hover buttons", { counts, buttonsLeft });
  const merge = await box(rows.worktree.locator(".pr-action"));
  const afterName = await rows.worktree.locator(".row-main .pr-action").count();
  check(afterName === 0 && Math.abs(merge.right - counts.right) <= 1, "what's next sits where line counts do, at the right end", { merge, counts, afterName });
  const lastRight = {};
  for (const [name, row] of Object.entries(rows)) {
    lastRight[name] = Math.round((await box(row.locator(".row-buttons > button").last())).right);
  }
  const rowRight = Math.round((await box(shopRow)).right);
  check(new Set(Object.values(lastRight)).size === 1 && rowRight - lastRight.project <= 4, "the hover buttons line up at the right edge on every row", { lastRight, rowRight });
  check((await page.locator('[aria-label$="purple dot"], .dot').count()) === 0, "no purple dots or their buttons anywhere");
  await page.mouse.move(700, 400); // off the sidebar
  check((await visibility(longRow.locator(".row-buttons"))) === "hidden", "hover buttons are hidden until hover");
  const before = await box(longRow.locator(".line-counts"));
  await longRow.locator(".label").hover();
  check((await visibility(longRow.locator(".row-buttons"))) === "visible", "and show on hover");
  const after = await box(longRow.locator(".line-counts"));
  check(before.left === after.left && before.top === after.top, "nothing moves when they show", { before, after });
  // A row with the focus still hides its + once the pointer leaves.
  const clicked = worktreeRow(/^Refactor the DB$/);
  await clicked.locator(".row-main").click();
  await clicked.locator(".row-main").focus();
  await page.mouse.move(700, 400);
  check(
    (await clicked.locator(".row-main").evaluate((el) => el === document.activeElement)) &&
      (await visibility(clicked.locator(".row-buttons"))) === "hidden",
    "a clicked row's buttons hide once the pointer leaves",
  );
  check(
    (await page.locator(".row.depth-1.selected .label").textContent()) === "Refactor the DB" && JSON.stringify(await tabs()) === JSON.stringify(["Refactor the DB *"]),
    "clicking a worktree opens its chat, selecting its row",
    await tabs(),
  );

  // ---- a row's line counts and what's next are icons, not buttons: clicking one is clicking the row
  const indicatorTags = await page.evaluate(() => [...document.querySelectorAll(".tree :is(.line-counts, .pr-action)")].map((el) => el.tagName));
  check(indicatorTags.length >= 2 && indicatorTags.every((tag) => tag === "SPAN"), "a row's line counts and what's next are icons, not buttons", indicatorTags);
  for (const indicator of [longRow.locator(".line-counts"), worktreeRow(/^Add login$/).locator(".pr-action")]) {
    await indicator.hover();
    // Longer than tooltips take to show.
    await page.waitForTimeout(700);
    const hovered = { background: await indicator.evaluate((el) => getComputedStyle(el).backgroundColor), tooltips: await page.locator(".tooltip").count() };
    check(hovered.background === "rgba(0, 0, 0, 0)" && hovered.tooltips === 0, "hovered, it gets no button's gray, and no tooltip: it says what it is", hovered);
  }
  await page.mouse.move(700, 400);
  await longRow.locator(".line-counts").click();
  await page.waitForFunction((label) => document.querySelector(".row.depth-1.selected .label")?.textContent === label, DOCS_TASK, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  check(
    (await page.locator(".row.depth-1.selected .label").textContent()) === DOCS_TASK &&
      JSON.stringify(await tabs()) === JSON.stringify([`${DOCS_TASK} *`]) &&
      (await page.locator('.side-tabs [data-side-tab="changes"]').count()) === 0,
    "clicking a worktree's line counts opens it as clicking its row does: its chat, not its changes",
    { selected: await page.locator(".row.depth-1.selected .label").textContent(), tabs: await tabs(), changes: await page.locator('.side-tabs [data-side-tab="changes"]').count() },
  );

  // ---- its Changes tab beside its chat: each changed file, and its lines. Its column starts closed: its button opens it, on a
  // new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  await page.locator(".side .changed-file").nth(1).waitFor({ timeout: 10000 });
  const changesPane = () =>
    page.evaluate(() => ({
      tab: document.querySelector(".side-tab.selected .label")?.textContent,
      pressed: document.querySelector('.panel-toggles button[aria-label="Side panel"]')?.getAttribute("aria-pressed"),
      files: [...document.querySelectorAll(".changed-file-header")].map((el) => el.textContent),
      added: [...document.querySelectorAll(".changes .diff-code-insert")].map((el) => el.textContent),
      removed: [...document.querySelectorAll(".changes .diff-code-delete")].map((el) => el.textContent),
    }));
  const shown = await changesPane();
  check(shown.tab === "Changes" && shown.pressed === "true", "a worktree's Changes tab shows beside its chat", shown);
  check(JSON.stringify(shown.files) === JSON.stringify(["docs.txt+1−1", "notes.txt+3"]), "it lists each changed file, untracked ones included, with only the counts it has", shown.files);
  check(shown.added.join("|") === "rewritten|a|b|c" && shown.removed.join("|") === "docs.txt", "with each file's added and removed lines", shown);
  await shot("changes.png", { x: 0, y: 0, width: 1200, height: 520 });
  fs.writeFileSync(path.join(docs, "notes.txt"), "a\nb\nc\nd\n");
  const updated = await page
    .waitForFunction(() => document.querySelectorAll(".changes .diff-code-insert").length === 5, null, { timeout: 15000 })
    .then(() => true, () => false);
  check(updated, "and it updates as files change");
  // A tab's × shows while it's hovered.
  await page.locator('.side-tabs [data-side-tab="changes"]').hover();
  await page.click('button[aria-label="Close Changes"]');
  await page.locator('.side-tabs [data-side-tab="new"]').hover();
  check((await page.locator('button[aria-label="Close New tab"]').count()) === 1, "the column's last tab, a new one, has an × (it closes the column)");
  await page.click('button[aria-label="Close New tab"]');
  await page.locator(".side").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check((await page.locator(".side").count()) === 0, "which, clicked, closes it");

  // ---- a task's row is its first chat; its agents (its other chats) have no rows: they're its page's tabs
  await worktreeRow(/^Plan the shop$/).locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".tree .row.selected")?.dataset.title === "Plan the shop");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Plan the shop *"]), "a task's row opens its first chat, its row alone: no agents' rows under it", await tabs());
  check((await page.locator(".main-header .chat-tab").count()) === 0, "no tabs over the chat");
  await shot("rows.png", { x: 0, y: 0, width: 1200, height: 420 });

  // ---- Claude's shortcuts for chats: ⇧⌘] / ⇧⌘[ and ⌃Tab go through the worktree's chats, its task's tabs; ⌘N opens the
  // project's Kanban, where the box's Worktree picker starts one in the worktree
  // Real key presses reach the app's shortcuts (before-input-event); Playwright's don't, so press
  // them the way Electron does.
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(
      ({ BrowserWindow }, [keyCode, modifiers]) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      },
      [keyCode, modifiers],
    );
  // Plan the shop's chats, as its tabs: its own (Spec Manager), then its agents', oldest first (Pick a theme, Set up payments).
  const chatOrder = ["Spec Manager", "Agent 1", "Agent 2"];
  /** The project's Kanban (New chat's, ⌘N's) shows the worktree's new chat, picked in its box's Worktree picker. */
  const pickWorktree = async (label) => {
    await page.locator(".kanban .new-chat").waitFor({ timeout: 5000 });
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: label, exact: true }).click();
    await page.locator(".new-chat:not(.docked)").waitFor({ timeout: 5000 });
  };
  /** Closes the storefront's new chat: shown by New chat (the Kanban) and its Worktree picker, then ⌘W. */
  const closeNewTabs = async () => {
    await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
    await pickWorktree("storefront");
    await shortcut("W", "meta");
    await page.locator(".new-chat").waitFor({ state: "detached", timeout: 5000 });
  };
  /** The chat shown is `title`, a chat with a row of its own (a task's first, or one with no folder): its row is the selected one. */
  const titleIs = (title) =>
    page
      .waitForFunction((t) => document.querySelector(".tree .row.selected")?.dataset.title === t, title, { timeout: 5000 })
      .then(() => true, () => false);
  /**
   * The chat shown is the task's on its tab `label` (its own chat's, Spec Manager; an agent's, Agent 1…), not a new chat: the
   * page is the task's, and that tab is the one selected over its chat. Its row is the selected one whichever it is.
   */
  const shows = (task, label = "Spec Manager") =>
    page
      .waitForFunction(
        ([task, label]) =>
          document.querySelector(".page-title .bar-title")?.textContent === task &&
          document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === label &&
          !document.querySelector(".new-chat"),
        [task, label],
        { timeout: 5000 },
      )
      .then(() => true, () => false);
  /** The shown task's chats' tabs over its chat, in order, the shown one starred: its own chat's (Spec Manager), then its agents'. */
  const chatTabs = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".main-header .main-tab-item")]
        .filter((el) => el.querySelector(".main-tab")?.dataset.view !== "tests")
        .map((el) => `${el.querySelector(".label").textContent}${el.classList.contains("selected") ? " *" : ""}`),
    );
  /** Waits up to 5s for the shown task's chats' tabs to be `want`; whether they were. */
  const tabsAre = async (want) => {
    for (const end = Date.now() + 5000; Date.now() < end; await page.waitForTimeout(100)) if (JSON.stringify(await chatTabs()) === JSON.stringify(want)) return true;
    return false;
  };
  /** Picks the shown task's tab `label`, over its chat. */
  const pickTab = (label) => page.locator(".main-header .main-tab", { hasText: exact(label) }).click();
  /** Shows the task's tab `label`: its row clicked (its own chat, Spec Manager), then, for an agent's, that tab picked. */
  const showTab = async (task, label = "Spec Manager") => {
    await worktreeRow(exact(task)).locator(".row-main").click();
    await shows(task);
    if (label !== "Spec Manager") await pickTab(label);
    await shows(task, label);
  };
  /** A new chat is shown, in the place whose row is selected. */
  const newChatShown = () =>
    page
      .waitForFunction(() => !!document.querySelector(".new-chat"), null, { timeout: 5000 })
      .then(() => true, () => false);
  await showTab("Plan the shop");
  await shortcut("]", "meta", "shift");
  const second = await shows("Plan the shop", chatOrder[1]);
  await shortcut("Tab", "control");
  const third = await shows("Plan the shop", chatOrder[2]);
  await shortcut("[", "meta", "shift");
  const backOne = await shows("Plan the shop", chatOrder[1]);
  await shortcut("Tab", "control", "shift");
  const backTwo = await shows("Plan the shop", chatOrder[0]);
  await shortcut("[", "meta", "shift");
  const wrapped = await shows("Plan the shop", chatOrder.at(-1));
  check(second && third && backOne && backTwo, "⇧⌘] / ⇧⌘[ and ⌃Tab / ⌃⇧Tab go through the worktree's chats in order, its task's tabs", chatOrder);
  check(wrapped, "and wrap around at the ends");
  const selectedRows = await page.locator(".tree .row.selected .label").allTextContents();
  check(JSON.stringify(selectedRows) === JSON.stringify(["Plan the shop"]), "its task's row stays the selected one, whichever of its chats shows", selectedRows);
  await shortcut("N", "meta");
  const kanban = await page
    .locator(".kanban")
    .waitFor({ timeout: 5000 })
    .then(() => true, () => false);
  check(
    kanban && (await shopRow.evaluate((el) => el.classList.contains("selected"))) && (await page.textContent('.new-chat button[aria-label="Worktree"]'))?.includes("New worktree"),
    "⌘N opens the project's Kanban, for a task in a new worktree, the project's row then the selected one",
    await tabs(),
  );
  await pickWorktree("storefront");
  check(
    (await newChatShown()) && (await page.locator(".row.depth-1.selected .label").textContent()) === "Plan the shop" && (await page.textContent('.new-chat button[aria-label="Worktree"]'))?.includes("storefront"),
    "the worktree picked in its box: a new chat in the worktree, whose row is then the selected one",
    await tabs(),
  );
  const sendIcon = await page.evaluate(() => ({
    send: document.querySelector('.composer button[aria-label="Send"] svg')?.getAttribute("class"),
    enter: document.querySelectorAll(".lucide-corner-down-left").length,
  }));
  check(sendIcon.send?.includes("lucide-circle-arrow-up") && sendIcon.enter === 0, "Send is a circled up arrow, with no enter icons anywhere", sendIcon);
  await shot("preview-new-chat-header.png", { x: 0, y: 0, width: 1200, height: 160 });
  await shortcut("Tab", "control");
  check(await shows("Plan the shop", chatOrder[0]), "and ⌃Tab goes from it to the first chat");
  await closeNewTabs();

  // ---- each task has its own column beside its chats, closed with no tabs to start: its chats share it; another task's, and
  // the new chat page's, are their own
  // The terminal, and the kinds of tab open beside the chat.
  const openPanes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-pane]")]
        .flatMap((el) => (el.dataset.pane === "side" ? [...el.querySelectorAll("[data-side-tab]")].map((t) => t.dataset.sideTab) : [el.dataset.pane]))
        .sort(),
    );
  const sideOf = async () => ({ panes: await openPanes(), pressed: await page.locator('.panel-toggles button[aria-label="Side panel"]').getAttribute("aria-pressed") });
  const atStart = await sideOf();
  // ⌘J: the terminal's tab, beside this chat.
  await shortcut("J", "meta");
  await page.locator('.side [data-side-tab="terminal"]').waitFor({ timeout: 5000 });
  const withTerminal = await openPanes();
  check(
    JSON.stringify(atStart) === '{"panes":[],"pressed":"false"}' && JSON.stringify(withTerminal) === '["terminal"]',
    "a task's column starts closed, with no tabs; ⌘J opens it with just the terminal's",
    { atStart, withTerminal },
  );
  // Its agent's chat (Pick a theme), on its tab.
  await showTab("Plan the shop", "Agent 1");
  await page.waitForTimeout(200);
  const otherChat = await openPanes();
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.click('.side-new-option:has-text("CI")');
  await page.locator('.side [data-side-tab="ci"]').waitFor({ timeout: 5000 });
  await showTab("Plan the shop");
  await page.waitForTimeout(200);
  const backToFirst = await openPanes();
  await showTab("Refactor the DB");
  await page.waitForTimeout(200);
  const otherTask = await sideOf();
  await showTab("Plan the shop", "Agent 1");
  await page.locator('.side [data-side-tab="ci"]').waitFor({ timeout: 5000 });
  const backToSecond = await sideOf();
  check(
    JSON.stringify(otherChat) === '["terminal"]' && JSON.stringify(backToFirst) === '["ci","terminal"]' && JSON.stringify(backToSecond) === '{"panes":["ci","terminal"],"pressed":"true"}',
    "the task's chats share it: switching between them shows its tabs, as they were left in any of them",
    { otherChat, backToFirst, backToSecond },
  );
  check(JSON.stringify(otherTask) === '{"panes":[],"pressed":"false"}', "another task's column is its own: closed, with no tabs, though this one's is open", otherTask);
  await shortcut("N", "meta");
  await pickWorktree("storefront");
  await newChatShown();
  await page.waitForTimeout(200);
  check(JSON.stringify(await sideOf()) === '{"panes":[],"pressed":"false"}', "and a new chat's page has its own, closed with no tabs to start", await sideOf());
  // Another task's chat, not its first (Add login's agent's, Fix login bug): its terminal opens in that task's column, not yet
  // opened.
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("panel:show", "terminal", id), ids["Fix login bug"]);
  await page.waitForTimeout(300);
  const whileElsewhere = await openPanes();
  await showTab("Add login", "Agent 1");
  await page.locator('.side [data-side-tab="terminal"]').waitFor({ timeout: 5000 }).catch(() => {});
  check(
    JSON.stringify(whileElsewhere) === "[]" && JSON.stringify(await openPanes()) === '["terminal"]',
    "a chat's agent opening the terminal opens its tab beside that chat (in its task's column), not the one shown",
    { whileElsewhere, then: await openPanes() },
  );
  // Closed again, for what follows: the new chat, and the columns opened here (⌥⌘B).
  await closeNewTabs();
  for (const [task, label] of [["Add login", "Agent 1"], ["Plan the shop"]]) {
    await showTab(task, label);
    if ((await page.locator("[data-pane]").count()) > 0) await shortcut("B", "meta", "alt");
    await page.waitForFunction(() => document.querySelectorAll("[data-pane]").length === 0, null, { timeout: 5000 });
  }

  // ---- renaming a chat: Rename in its row's menu, the name typed in place. A chat with a row of its own: one with no folder,
  // in a project without one (a task's agents have no rows)
  const renameInput = page.locator(".tree .row-input");
  await tab("Outline a talk").click({ button: "right" });
  await page.getByRole("menu").waitFor();
  check(
    JSON.stringify(await menuEntries()) === JSON.stringify(["Rename R", "Mark as unread U", "Close C", "Delete… D"]),
    "a chat's row's menu: Rename, Mark as unread, Close, Delete…, each with its key (no Copy worktree name: it has no worktree)",
    await menuEntries(),
  );
  await page.mouse.move(700, 600);
  const rowLook = await tab("Outline a talk").evaluate((el) => getComputedStyle(el).backgroundColor);
  check(rowLook !== "rgba(0, 0, 0, 0)", "the row keeps its hover look while its menu is open", rowLook);
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await renameInput.waitFor();
  await page.waitForTimeout(100);
  check(await renameInput.evaluate((el) => el === document.activeElement && el.value === "Outline a talk"), "Rename puts its name in place of the row's, with the focus");
  await renameInput.fill("Something else");
  await renameInput.press("Escape");
  await tab("Outline a talk").waitFor();
  check(JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).title === "Outline a talk", "Escape leaves the name as it was");
  await tab("Outline a talk").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await renameInput.fill("Outline the talk");
  await renameInput.press("Enter");
  await tab("Outline the talk").waitFor();
  check(JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).title === "Outline the talk", "Enter saves the new name");
  // A double-click on its row renames it too.
  await tab("Outline the talk").locator(".row-main").dblclick();
  await renameInput.waitFor({ timeout: 3000 });
  check(await renameInput.evaluate((el) => el === document.activeElement && el.value === "Outline the talk"), "a double-click on a chat's row puts its name in place of the row's, with the focus");
  await renameInput.fill("Outline a talk");
  await renameInput.press("Enter");
  await tab("Outline a talk").waitFor();

  // ---- closing a chat puts it in its place's history (its project's, here, with no folder); choosing it there brings it back
  await tab("Draft a post").locator(".row-main").click();
  await titleIs("Draft a post");
  await tab("Outline a talk").locator(".row-main").click();
  await titleIs("Outline a talk");
  await tab("Outline a talk").hover();
  await tab("Outline a talk").getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Close" }).click();
  const back = await titleIs("Draft a post");
  check(back && JSON.stringify(await tabs()) === JSON.stringify(["Jot down ideas", "Draft a post *"]), "Close in its ⋯ closes it, going back to the one shown before it", await tabs());
  check(typeof JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).archivedAt === "number", "the chat is kept, closed");
  await page.click('button[aria-label="Past chats"]');
  await page.locator(".chat-history").waitFor();
  check(JSON.stringify(await page.locator(".chat-history .menu-item").allTextContents()) === JSON.stringify(["Outline a talk"]), "its place's history lists it", await page.locator(".chat-history .menu-item").allTextContents());
  await shot("history.png", { x: 0, y: 0, width: 1200, height: 160 });
  await page.locator(".chat-history .menu-item", { hasText: "Outline a talk" }).click();
  check(
    (await titleIs("Outline a talk")) && JSON.stringify(await tabs()) === JSON.stringify(["Jot down ideas", "Outline a talk *", "Draft a post"]),
    "choosing it there gives it its row again, in its place, and shows it",
    await tabs(),
  );
  check(JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).archivedAt === undefined, "and it's no longer closed");
  check((await page.locator('button[aria-label="Past chats"]').count()) === 0, "with none left, the Past chats button goes");

  // ---- ⌘W closes the shown chat, not the window: here, a task's agent's (Pick a theme, Agent 1), into its worktree's history
  await showTab("Plan the shop", "Agent 2");
  await pickTab("Agent 1");
  await shows("Plan the shop", "Agent 1");
  await shortcut("W", "meta");
  // Set up payments, its other agent, shown before it: its first agent now.
  const closedByKey = await tabsAre(["Spec Manager", "Agent 1 *"]);
  check(
    closedByKey &&
      (await savedSoon(() => typeof JSON.parse(fs.readFileSync(threadFile("Pick a theme"), "utf8")).archivedAt === "number")) &&
      (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1,
    "⌘W closes the shown chat, going back to the one before; the window stays",
    await chatTabs(),
  );

  // ---- a new chat: ⌘W goes back to another of the worktree's chats; with none, the new chat
  // becomes one for a new worktree
  const newWorktreeMode = () =>
    page
      .waitForFunction(() => document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent.includes("New worktree"), null, { timeout: 5000 })
      .then(() => true, () => false);
  const backToChats = JSON.stringify(["Spec Manager", "Agent 1 *"]);
  await shortcut("N", "meta");
  await pickWorktree("storefront");
  await newChatShown();
  await shortcut("W", "meta");
  check((await shows("Plan the shop", "Agent 1")) && JSON.stringify(await chatTabs()) === backToChats, "⌘W on a new chat goes back to the chat shown before", await chatTabs());
  await worktreeRow(/^done-work$/).locator(".row-main").click();
  await newChatShown();
  await shortcut("W", "meta");
  check((await newWorktreeMode()) && (await page.locator(".kanban").count()) === 1, "in a worktree with no chats, it makes the new chat one for a new worktree: the project's Kanban");
  await showTab("Plan the shop");
  const closeWindow = await app.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu().items.flatMap((menu) => menu.submenu?.items ?? []);
    return items.find((item) => item.role === "close")?.accelerator;
  });
  check(closeWindow === "CmdOrCtrl+Shift+W", "the window closes with ⇧⌘W instead", closeWindow);
  // The agent's chat closed by ⌘W, chosen in its worktree's history: its tab again, in its place (the older, Agent 1), shown.
  await page.click('button[aria-label="Past chats"]');
  check(JSON.stringify(await page.locator(".chat-history .menu-item").allTextContents()) === JSON.stringify(["Pick a theme"]), "the agent's chat ⌘W closed is in its worktree's history", await page.locator(".chat-history .menu-item").allTextContents());
  await page.locator(".chat-history .menu-item", { hasText: "Pick a theme" }).click();
  check(await tabsAre(["Spec Manager", "Agent 1 *", "Agent 2"]), "choosing it there gives it its tab again, in its place, and shows it", await chatTabs());
  await page.hover('.panel-toggles button[aria-label="Side panel"]');
  const keysTip = page.getByRole("tooltip").filter({ hasText: "Side panel" });
  await keysTip.waitFor({ timeout: 5000 });
  check((await keysTip.textContent()) === "Side panel⌥⌘B", "the side panel button's tooltip shows its shortcut", await keysTip.textContent());
  await page.mouse.move(700, 400);

  // ---- once nothing is uncommitted, the line counts go; its branch being merged, nothing shows
  git(docs, "checkout", "--", "docs.txt");
  fs.rmSync(path.join(docs, "notes.txt"));
  const cleared = await longRow
    .locator(".line-counts")
    .waitFor({ state: "detached", timeout: 15000 })
    .then(() => true, () => false);
  check(cleared && (await longRow.locator(".pr-action").count()) === 0, "once nothing is uncommitted, the line counts go; merged, nothing takes their place");

  // ---- a clean worktree's Changes pane says so
  await longRow.locator(".row-main").click();
  await page.waitForFunction((label) => document.querySelector(".row.depth-1.selected .label")?.textContent === label, DOCS_TASK, { timeout: 5000 });
  await shortcut("B", "meta", "alt");
  // The column comes back on a new tab: Changes, from it.
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  await page.locator(".side .empty-state").waitFor({ timeout: 10000 }).catch(() => {});
  check(
    (await page.locator(".side .empty-state p").textContent().catch(() => null)) === "No changes" && (await page.locator(".side .changed-file").count()) === 0,
    "with nothing changed since it left main, the Changes tab says so, with no empty file in it",
  );
  await shortcut("B", "meta", "alt");
  await page.locator(".side").waitFor({ state: "detached" });

  // ---- clicking what's next is clicking the row: the worktree, where the suggestion over the input box does it
  // (not its changes: it has none, or it wouldn't be Create PR)
  const loginBefore = JSON.stringify(savedThreads().filter((t) => t.worktreeLabel === "login-feature").map((t) => t.messages.length));
  await worktreeRow(/^Add login$/).locator(".pr-action").click();
  const openedByAction = await page
    .waitForFunction(() => document.querySelector(".row.depth-1.selected .label")?.textContent === "Add login", null, { timeout: 5000 })
    .then(() => true, () => false);
  const suggested = await page.locator(".composer-suggestion .pr-suggestion").waitFor({ timeout: 10000 }).then(() => true, () => false);
  await page.waitForTimeout(500);
  check(
    openedByAction &&
      suggested &&
      (await page.locator(".side").count()) === 0 &&
      (await page.locator(".composer-suggestion .pr-suggestion").innerText()) === "Create PR" &&
      JSON.stringify(savedThreads().filter((t) => t.worktreeLabel === "login-feature").map((t) => t.messages.length)) === loginBefore,
    "clicking a row's Create PR icon opens that worktree, as clicking the row does, with Create PR suggested over the input box and no Changes beside it; it sends nothing",
    { openedByAction, suggested, side: await page.locator(".side-tab.selected .label").textContent().catch(() => null) },
  );
  await worktreeRow(/^done-work$/).locator(".row-main").click();
  const openedEmpty = await page
    .waitForFunction(() => document.querySelector(".row.depth-1.selected .label")?.textContent === "done-work", null, { timeout: 5000 })
    .then(() => true, () => false);
  check(openedEmpty && (await page.locator(".new-chat").count()) === 1, "one with no chats opens a new chat in it", await tabs());

  // ---- every icon centered in its box, and on its row's center line (a place's first line: its name's)
  for (const [name, row] of Object.entries(rows)) {
    await row.hover();
    const off = await row.evaluate((el) => {
      const mid = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      const rowY = mid(el.querySelector(".row-main").getBoundingClientRect()).y;
      const out = [];
      for (const b of el.querySelectorAll(".row-buttons > button")) {
        const bm = mid(b.getBoundingClientRect());
        const im = mid(b.querySelector("svg").getBoundingClientRect());
        out.push({ what: b.getAttribute("aria-label"), dx: im.x - bm.x, dy: im.y - bm.y, boxDy: bm.y - rowY });
      }
      for (const svg of el.querySelectorAll(".row-main svg")) {
        out.push({ what: svg.getAttribute("class"), dx: 0, dy: mid(svg.getBoundingClientRect()).y - rowY, boxDy: 0 });
      }
      return out;
    });
    const bad = off.filter((o) => Math.abs(o.dx) > 0.5 || Math.abs(o.dy) > 0.5 || Math.abs(o.boxDy) > 0.5);
    check(off.length > 0 && bad.length === 0, `${name} row: ${off.length} icons centered`, bad);
  }

  // ---- merging is a task's, from its own row: a project's row has no merge button
  await shopRow.hover();
  const order = await shopRow.locator(".row-buttons > button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(JSON.stringify(order) === JSON.stringify(["More"]), "a project's row: just ⋯, no gear (its settings are in ⋯) and no merge button", order);

  // ---- no row looks hovered unless it is (or its menu is open)
  const highlighted = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".tree .row")]
        .filter((row) => !row.classList.contains("selected") && getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)")
        .map((row) => row.querySelector(".label")?.textContent),
    );
  await page.mouse.move(700, 400);
  await page.waitForTimeout(200);
  check((await highlighted()).length === 0, "with the pointer away, no row looks hovered (expanded groups included)", await highlighted());

  // ---- right-click menus
  const menuItems = menuEntries;
  const closeMenu = async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
  };
  // Warnings are the app's own dialogs; count any native message box, which should never show.
  await app.evaluate(({ dialog }) => {
    globalThis.nativeBoxes = 0;
    dialog.showMessageBox = async () => {
      globalThis.nativeBoxes++;
      return { response: 1, checkboxChecked: false };
    };
  });
  const alert = page.getByRole("alertdialog");
  const alertText = async () => ({
    title: await alert.locator(".alert-title").textContent(),
    detail: await alert.locator(".alert-description").textContent(),
    buttons: await alert.getByRole("button").allTextContents(),
  });

  // What's copied is noted, not put on the clipboard.
  await page.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (text) => void window.copied.push(text);
  });
  const dbRow = worktreeRow(/^Refactor the DB$/);
  await dbRow.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  check(
    JSON.stringify(await menuItems()) === JSON.stringify(["Open in", "Copy worktree name W", "Rename R", "Mark as unread U", "Archive A", "Delete… D"]),
    "a task's menu: Open in, Copy worktree name, Rename, Mark as unread, Archive, Delete…",
    await menuItems(),
  );
  const worktreeLook = await dbRow.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, buttons: getComputedStyle(el.querySelector(".row-buttons")).visibility }));
  check(worktreeLook.background !== "rgba(0, 0, 0, 0)" && worktreeLook.buttons === "visible", "the task keeps its hover look while its menu is open", worktreeLook);
  check(JSON.stringify(await highlighted()) === JSON.stringify(["Refactor the DB"]), "and it's the only row that does", await highlighted());
  await page.getByRole("menuitem", { name: "Copy worktree name" }).click();
  await page.getByRole("menu").waitFor({ state: "detached" });
  check(JSON.stringify(await page.evaluate(() => window.copied)) === '["db-refactor"]', "Copy worktree name copies its worktree's name, not its chat's", await page.evaluate(() => window.copied));
  await dbRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await alert.waitFor({ timeout: 5000 });
  const asked = await alertText();
  check(
    asked.title === "Delete “db-refactor”?" &&
      asked.detail === "This worktree has the db-refactor branch, and its 1 chat. Are you sure you want to delete them? This is irreversible." &&
      JSON.stringify(asked.buttons) === JSON.stringify(["Cancel", "Delete"]),
    "it asks first, in the app's own dialog, and says it's irreversible",
    asked,
  );
  const deleteLook = await alert.getByRole("button", { name: "Delete" }).evaluate((el) => ({
    red: getComputedStyle(el).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue("--danger").trim().replace(/^#(..)(..)(..)$/, (_, r, g, b) => `rgb(${parseInt(r, 16)}, ${parseInt(g, 16)}, ${parseInt(b, 16)})`),
    focused: document.activeElement?.textContent,
  }));
  check(deleteLook.red && deleteLook.focused === "Cancel", "Delete is red, and Cancel has the focus", deleteLook);
  await shot("delete-worktree.png", { x: 0, y: 0, width: 1200, height: 780 });
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await dbRow.count()) === 1 && fs.existsSync(db) && fs.existsSync(threadFile("Refactor the DB")), "Cancel keeps everything");
  await dbRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await alert.getByRole("button", { name: "Delete" }).click();
  await dbRow.waitFor({ state: "detached", timeout: 15000 });
  check(!fs.existsSync(db), "Delete removes its folder");
  check(git(shop, "branch", "--list", "db-refactor") === "" && !worktreeBranches(shop).includes("db-refactor"), "and its branch");
  check(!fs.existsSync(threadFile("Refactor the DB")), "and its chat");

  // A chat's Delete… asks in the app too: a task's agent's (Add login's, Fix login bug), from its tab's ×, as it has no row.
  await showTab("Add login", "Agent 1");
  await page.click('button[aria-label="Past chats"]');
  check(JSON.stringify(await page.locator(".chat-history .menu-item").allTextContents()) === JSON.stringify(["Old idea"]), "a chat closed before is in its worktree's history", await page.locator(".chat-history .menu-item").allTextContents());
  await page.keyboard.press("Escape");
  await page.locator(".chat-history").waitFor({ state: "detached" });
  const closeAgent = page.locator('.main-header button[aria-label="Close Agent 1"]');
  await closeAgent.click();
  await alert.waitFor({ timeout: 5000 });
  const chatAsk = await alertText();
  check(chatAsk.title === "Delete “Fix login bug”?" && chatAsk.detail === "This can’t be undone.", "deleting a chat asks first, in the app", chatAsk);
  await page.keyboard.press("Escape");
  await alert.waitFor({ state: "detached" });
  check(fs.existsSync(threadFile("Fix login bug")) && JSON.stringify(await chatTabs()) === JSON.stringify(["Spec Manager", "Agent 1 *"]), "Escape keeps it", await chatTabs());
  await closeAgent.click();
  await alert.getByRole("button", { name: "Delete" }).click();
  await closeAgent.waitFor({ state: "detached", timeout: 5000 });
  check(!fs.existsSync(threadFile("Fix login bug")), "Delete deletes it");
  check((await shows("Add login")) && (await tabsAre(["Spec Manager *"])), "and shows the worktree's other chat, its task's own", await chatTabs());

  await blogRow.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  check(
    JSON.stringify(await menuItems()) === JSON.stringify(["Rename R", "Settings… S", "Remove…"]),
    "a project's menu: Rename, Settings…, Remove (clicked, it opens its Kanban)",
    await menuItems(),
  );
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  await alert.waitFor({ timeout: 5000 });
  const removeAsk = await alertText();
  check(
    removeAsk.title === "Remove “blog”?" &&
      removeAsk.detail === "Are you sure you want to remove this project from the sidebar?" &&
      JSON.stringify(removeAsk.buttons) === JSON.stringify(["Cancel", "Remove"]),
    "Remove… asks first",
    removeAsk,
  );
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await blogRow.count()) === 1 && !JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "p-blog").removedAt, "Cancel keeps it");
  await blogRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  await alert.getByRole("button", { name: "Remove" }).click();
  await blogRow.waitFor({ state: "detached" });
  const savedBlog = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "p-blog");
  check(
    typeof savedBlog?.removedAt === "number" && fs.existsSync(path.join(blog, "README.md")) && fs.existsSync(blogDone) && fs.existsSync(threadFile("Blog chat")),
    "Remove takes it out of the app only: its folders and chats stay",
    savedBlog,
  );
  await page.evaluate((dir) => window.api.addProject(dir), blog);
  await page.reload();
  await blogRow.waitFor({ timeout: 15000 });
  check((await page.locator(".tree > .group").last().locator(".row.depth-0 .label").textContent()) === "blog", "adding it again puts it back, under the others");
  await worktreeRow(/^Blog chat$/).locator(".row-main").click();
  check((await titleIs("Blog chat")) && (await tab("Blog chat").count()) === 1, "with its chats", await tabs());

  // ---- a project, clicked, opens its Kanban, its new-chat page, with no placeholder rows in the sidebar
  const placeholders = () => page.locator(".tree .row .label", { hasText: /^New (worktree|chat)$/ }).count();
  await shopRow.hover();
  await shopRow.locator(".row-main").click();
  await page.waitForSelector(".kanban .new-chat");
  check((await placeholders()) === 0, "a project, clicked, opens its Kanban, with no placeholder row");
  check(((await page.textContent('.new-chat button[aria-label="Worktree"]')) ?? "").includes("New worktree"), "set to a new worktree");
  // The project it will be in is what's selected, not the New chat item.
  check(
    (await shopRow.evaluate((el) => el.classList.contains("selected"))) && (await page.locator(".sidebar-top .row-main[aria-current]").count()) === 0,
    "and its project is highlighted instead, not New chat",
  );

  // ---- archiving a worktree takes it out of the sidebar, its folder moved into .archived beside it; Settings puts it back
  const loginRow = worktreeRow(/^Add login$/);
  const loginAway = path.join(WORK, ".archived", "shop-login");
  const listedAt = () => git(shop, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length));
  const orderBefore = await page.locator(".tree .row.depth-1 .label").allTextContents();
  await archive(loginRow);
  await loginRow.waitFor({ state: "detached", timeout: 5000 });
  check(
    (await savedSoon(() => !fs.existsSync(login) && fs.existsSync(path.join(loginAway, "login.txt")))) &&
      listedAt().includes(loginAway) &&
      worktreeBranches(shop).includes("login-feature") &&
      fs.existsSync(threadFile("Add login")) &&
      (await alert.count()) === 0,
    "Archive takes a worktree with nothing uncommitted out of the sidebar at once, its folder moved into .archived beside it (as git has it); its branch and chats stay",
    { listed: listedAt(), there: fs.existsSync(login) },
  );
  await page.locator(".sidebar-bottom .row-main").click();
  await page.locator(".settings-nav").getByRole("button", { name: "Archived worktrees", exact: true }).click();
  const archivedRow = page.locator('.settings-section[data-section="worktrees"] .archived li', { hasText: "login-feature" });
  await archivedRow.waitFor({ timeout: 5000 });
  check((await archivedRow.textContent()) === "login-feature", "Settings lists it under Archived worktrees (its project unnamed, as it's the only one's there)", await archivedRow.textContent());
  await page.getByRole("button", { name: "Restore login-feature" }).click();
  await page.getByText("No archived worktrees").waitFor({ timeout: 5000 });
  await page.keyboard.press("Escape");
  await loginRow.waitFor({ timeout: 5000 });
  check(
    JSON.stringify(await page.locator(".tree .row.depth-1 .label").allTextContents()) === JSON.stringify(orderBefore),
    "Restore puts it back in the sidebar, in its place",
    await page.locator(".tree .row.depth-1 .label").allTextContents(),
  );
  check(
    fs.existsSync(path.join(login, "login.txt")) && listedAt().includes(login) && !fs.existsSync(path.join(WORK, ".archived")),
    "and its folder back where it was, the emptied .archived gone",
    listedAt(),
  );
  // With uncommitted changes, it asks first.
  fs.writeFileSync(path.join(login, "wip.txt"), "work in progress\n");
  await loginRow.locator(".line-counts").waitFor({ timeout: 15000 });
  await archive(loginRow);
  await alert.waitFor({ timeout: 5000 });
  const archiveAsk = await alertText();
  check(
    archiveAsk.title === "Archive “login-feature”?" &&
      archiveAsk.detail === "This worktree has uncommitted changes (+1 −0). Are you sure you want to archive it?" &&
      JSON.stringify(archiveAsk.buttons) === JSON.stringify(["Cancel", "Archive"]),
    "archiving a worktree with uncommitted changes asks first",
    archiveAsk,
  );
  await shot("preview-archive-confirm.png", { x: 0, y: 0, width: 1200, height: 780 });
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await loginRow.count()) === 1, "Cancel keeps it");
  await archive(loginRow);
  await alert.getByRole("button", { name: "Archive" }).click();
  await loginRow.waitFor({ state: "detached", timeout: 5000 });
  check(await savedSoon(() => fs.existsSync(path.join(loginAway, "wip.txt"))), "Archive archives it, its changes moved with its folder");

  // ---- an archived worktree deleted from Settings, once the user's sure
  await page.locator(".sidebar-bottom .row-main").click();
  await page.locator(".settings-nav").getByRole("button", { name: "Archived worktrees", exact: true }).click();
  await archivedRow.waitFor({ timeout: 5000 });
  await archivedRow.hover();
  await shot("archived-worktrees.png", { x: 0, y: 0, width: 1200, height: 780 });
  await page.getByRole("button", { name: "Delete login-feature" }).click();
  await alert.waitFor({ timeout: 5000 });
  const deleteAsk = await alertText();
  check(
    deleteAsk.title === "Delete “login-feature”?" &&
      deleteAsk.detail === "This worktree has the login-feature branch, and its 2 chats. Are you sure you want to delete them? This is irreversible." &&
      JSON.stringify(deleteAsk.buttons) === JSON.stringify(["Cancel", "Delete"]),
    "an archived worktree's Delete, beside Restore, asks first",
    deleteAsk,
  );
  await shot("delete-archived-worktree.png", { x: 0, y: 0, width: 1200, height: 780 });
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await archivedRow.count()) === 1 && fs.existsSync(loginAway) && fs.existsSync(threadFile("Add login")), "Cancel keeps it");
  await page.getByRole("button", { name: "Delete login-feature" }).click();
  await alert.getByRole("button", { name: "Delete" }).click();
  await page.getByText("No archived worktrees").waitFor({ timeout: 15000 });
  check(
    !fs.existsSync(path.join(WORK, ".archived")) &&
      !listedAt().includes(loginAway) &&
      git(shop, "branch", "--list", "login-feature") === "" &&
      !fs.existsSync(threadFile("Add login")) &&
      !fs.existsSync(threadFile("Old idea")),
    "Delete deletes its folder, its branch and its chats (closed ones too)",
    listedAt(),
  );
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // ---- right-clicking empty space: New project (Local, here), named in place, made with a folder of its own
  await projectRow("shop").locator(".row-caret").click(); // collapse both, so there's empty space to click
  await projectRow("blog").locator(".row-caret").click();
  const rightClickEmpty = async () => {
    const tree = await page.locator(".tree").boundingBox();
    await page.mouse.click(tree.x + 60, tree.y + tree.height - 12, { button: "right" });
    await page.getByRole("menu").waitFor();
  };
  const pickFolder = (dir) =>
    app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, dir);
  await rightClickEmpty();
  check(JSON.stringify(await menuItems()) === JSON.stringify(["New project"]), "right-clicking empty space offers New project", await menuItems());
  await page.getByRole("menuitem", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: "Local" }).click();
  const nameInput = page.locator(".tree .row-input");
  await nameInput.waitFor();
  await page.waitForFunction(() => document.activeElement?.matches(".row-input"));
  await page.keyboard.type("newproj");
  await page.keyboard.press("Enter");
  await projectRow("newproj").waitFor({ timeout: 15000 });
  // Its row and page are there at once; then it's made, its Kanban shown.
  await page.waitForFunction(() => document.querySelector(".kanban .bar-title")?.textContent === "Project newproj", null, { timeout: 15000 });
  check((await page.locator(".tree > .group").last().locator(".row.depth-0 .label").textContent()) === "newproj", "it's named in place, and shows under the other projects");
  const made = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.name === "newproj");
  check(
    made?.path === path.join(DATA, "projects", "newproj") && fs.existsSync(path.join(made.path, ".git")) && (await page.locator(".page.settings").count()) === 0,
    "made with a folder of its own where new projects go, a git repository, with nothing more to set",
    made,
  );
  check(((await page.textContent('.new-chat button[aria-label="Project"]')) ?? "").includes("newproj"), "and the new-chat page opens on it");
  // Choose folder… in the project picker makes a project of a plain folder too, not only a repository's: its chats work in it.
  await pickFolder(plain);
  await page.click('.new-chat button[aria-label="Project"]');
  await page.getByRole("option", { name: "Choose folder…" }).click();
  await projectRow("plain").waitFor({ timeout: 5000 });
  await shot("plain-folder.png", { x: 0, y: 0, width: 1200, height: 780 });
  const plainPage = {
    project: (await page.textContent('.new-chat button[aria-label="Project"]')) ?? "",
    worktreePicker: await page.locator('.new-chat button[aria-label="Worktree"]').count(),
    alerts: await alert.count(),
  };
  await projectRow("plain").locator(".row-main").click();
  const plainKanban = await page.locator(".kanban .bar-title").innerText({ timeout: 5000 }).catch(() => null);
  check(
    plainPage.project.includes("plain") && plainPage.worktreePicker === 0 && plainPage.alerts === 0 && plainKanban === "Project plain",
    "a plain folder, not a git repository, is a project too: no worktrees to pick for a new chat there, and clicked, its Kanban, as every project",
    { ...plainPage, plainKanban },
  );
  const beforePlain = new Set(savedThreads().map((t) => t.id));
  await page.fill(".new-chat textarea", "In a plain folder");
  await page.press(".new-chat textarea", "Enter");
  let inPlain;
  for (const end = Date.now() + 10000; !inPlain && Date.now() < end; await new Promise((r) => setTimeout(r, 100))) inPlain = savedThreads().find((t) => !beforePlain.has(t.id));
  check(inPlain?.worktreePath === fs.realpathSync(plain), "a chat there works in the folder itself", inPlain && { worktreePath: inPlain.worktreePath, label: inPlain.worktreeLabel });
  check((await app.evaluate(() => globalThis.nativeBoxes)) === 0, "no native message boxes along the way");

  // ---- no focus rings, even from the keyboard
  await page.locator(".row-main").first().focus();
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => {
    const el = document.activeElement;
    return { tag: el?.tagName, focusVisible: el?.matches(":focus-visible"), outline: el && getComputedStyle(el).outlineStyle };
  });
  check(ring.focusVisible === true && ring.outline === "none", "no focus ring, even from the keyboard", ring);

  // ---- the sidebar resizes by dragging its edge, within limits, and keeps its width
  const sidebarWidth = async () => Math.round((await page.locator(".sidebar").boundingBox()).width);
  check((await sidebarWidth()) === 264, "the sidebar starts 264px wide", await sidebarWidth());
  const dragEdge = async (dx) => {
    const edge = await page.locator('.app > [role="separator"]').boundingBox();
    const x = edge.x + edge.width / 2;
    const y = edge.y + edge.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 10 });
    await page.mouse.up();
  };
  await dragEdge(80);
  check((await sidebarWidth()) === 344, "dragging its edge resizes it", await sidebarWidth());
  await dragEdge(600);
  check((await sidebarWidth()) === 480, "up to 480px", await sidebarWidth());
  await dragEdge(-800);
  check((await sidebarWidth()) === 200, "and down to 200px", await sidebarWidth());
  await dragEdge(100);
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  check((await sidebarWidth()) === 300, "it keeps its width after a reload", await sidebarWidth());
  const isolated = fs.readdirSync(path.join(DATA, "chromium")).includes("Local Storage");
  check(isolated, "and saves it under the test's data dir, not the real profile");

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
