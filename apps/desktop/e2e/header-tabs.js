// The chat's header's tabs and the column's: a project's new chat's page is its Kanban, with no tabs; the task it starts is a
// spec to begin with, its header Back, then Spec Manager, Tests and +, side by side at the left; the chat's one tab, Spec
// Manager (none with an ×), shows it as its mode has it, a spec or the conversation, and its right-click menu (and nowhere
// else's) switches it to the other: the chat's mode, or on a new chat's page, new chats'; tabs are dragged into another order (kept after a
// reload) without picking one, Tests staying last over a task, and the column's tabs too; the column's + is as tall as its
// row, all of it hovered and clicked, its gray as small as before. Replies come from the mock model (--mock-ai).
// Usage: node e2e/header-tabs.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "header-tabs");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo-repo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
  } catch {
    return null;
  }
};
/** The one chat's mode, as saved; the app's, which new chats start in (none saved: Spec). */
const chatMode = () => readJson(path.join("threads", fs.readdirSync(path.join(DATA, "threads")).find((f) => f.endsWith(".json")))).mode;
const appMode = () => readJson("chat-settings.json")?.mode;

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

  const until = async (test, timeout = 5000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await test()) return true;
      await page.waitForTimeout(50);
    }
    return false;
  };
  /** The header's tabs, in order: the shown one starred, one with an × marked so. */
  const header = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".main-header .main-tab-item")].map(
        (t) => t.querySelector(".main-tab").textContent + (t.querySelector('.main-tab[data-state="active"]') ? "*" : "") + (t.querySelector(".main-tab-close") ? "×" : ""),
      ),
    );
  const headerIs = (tabs) => until(async () => same(await header(), tabs));
  /** What the chat's one tab shows, as its mode has it: "spec", or "chat" (the conversation). */
  const view = () => page.locator(".main-header .main-tab").first().getAttribute("data-view");
  const space = page.locator(".main-header .main-header-space");
  const menuItems = () => page.locator(".menu .menu-item").allTextContents();
  /** Drags `from` to where `to` is, a few pixels past its middle, as a hand would. */
  const drag = async (from, to) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    const dir = b.x < a.x ? -1 : 1;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + dir * 8, a.y + a.height / 2, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2 + dir * 4, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
  };

  // ---- the project's new chat's page, its Kanban: no tabs; then the task it starts: a spec, its header Back, then Spec
  // Manager, Tests and +, side by side at the left
  check(
    same(await header(), []) && (await page.locator(".kanban .bar-title").textContent()) === "Project demo",
    "a project's new chat's page is its Kanban: its name, no tabs",
    await header(),
  );
  await page.locator(".new-chat textarea").fill("make a video");
  await page.locator(".new-chat textarea").press("Enter");
  await page.waitForSelector(".messages:not([hidden]) .spec-item", { timeout: 20000 });
  check(same(await header(), ["Spec Manager*", "Tests"]) && chatMode() === "spec" && appMode() === undefined, "the chat's a spec, with Spec Manager and Tests", {
    header: await header(),
    chat: chatMode(),
    app: appMode(),
  });
  const placed = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const header = box(document.querySelector(".main-header"));
    const back = box(document.querySelector(".main-header .bar-back"));
    const [spec, tests] = [...document.querySelectorAll(".main-header .main-tab-item")].map(box);
    const add = box(document.querySelector('.main-header button[aria-label="New agent"]'));
    return {
      backFromLeft: Math.round(back.left - header.left),
      specAfterBack: Math.round(spec.left - back.right),
      testsAfterSpec: Math.round(tests.left - spec.right),
      addAfterTests: Math.round(add.left - tests.right),
      spaceAfter: Math.round(header.right - add.right),
    };
  });
  check(
    placed.backFromLeft < 20 && placed.specAfterBack < 8 && placed.testsAfterSpec === 0 && placed.addAfterTests === 0 && placed.spaceAfter > 200,
    "Back at the header's left, then Spec Manager, Tests and + beside it, + the very last",
    placed,
  );

  // ---- the chat's one tab, its mode's, right-clicked (and nothing else in the header): the other mode; no tab has an ×
  await space.click({ button: "right" });
  await page.waitForTimeout(200);
  const elsewhere = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  await page.locator(".main-tab", { hasText: "Tests" }).click({ button: "right" });
  await page.waitForTimeout(200);
  const onTests = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  check(elsewhere === 0 && onTests === 0, "right-clicking the header's space, or Tests: no menu", { elsewhere, onTests });
  await page.locator(".main-tab", { hasText: "Spec Manager" }).click({ button: "right" });
  await page.waitForTimeout(200);
  check(same(await menuItems(), ["Chat mode"]), "right-clicking Spec Manager: Chat mode", await menuItems());
  await page.locator(".menu .menu-item", { hasText: "Chat mode" }).click();
  await until(async () => (await view()) === "chat" && chatMode() === "legacy");
  check(
    same(await header(), ["Spec Manager*", "Tests"]) && (await view()) === "chat" && chatMode() === "legacy" && appMode() === undefined && (await page.locator(".messages:not([hidden]) .message").count()) > 0,
    "Chat mode makes the chat a conversation, its one tab still Spec Manager, showing it so, with no ×; not new chats'",
    { header: await header(), view: await view(), chat: chatMode(), app: appMode() },
  );
  await page.locator('.main-tab[data-view="chat"]').click({ button: "right" });
  await page.waitForTimeout(200);
  check(same(await menuItems(), ["Spec mode"]), "right-clicking it then: Spec mode", await menuItems());
  await page.locator(".menu .menu-item", { hasText: "Spec mode" }).click();
  await until(async () => (await view()) === "spec" && chatMode() === "spec");
  check(
    same(await header(), ["Spec Manager*", "Tests"]) && (await view()) === "spec" && chatMode() === "spec" && (await page.locator(".messages:not([hidden]) .spec-item").count()) === 1 && (await page.locator(".main-tab-close").count()) === 0,
    "Spec mode makes it a spec again, shown so, with no ×",
    { header: await header(), view: await view(), chat: chatMode() },
  );

  // ---- a worktree's new chat page (its project's Kanban, the worktree picked in its box): the same menu switches the mode
  // new chats start in
  /** The task's worktree's new chat page, from its project's Kanban (Back). */
  const newChatPage = async () => {
    if ((await page.locator(".kanban").count()) === 0) await page.locator(".bar-back").click();
    await page.locator(".kanban .new-chat").waitFor();
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    const trees = (await page.getByRole("option").allInnerTexts()).map((t) => t.trim()).filter((t) => t !== "New worktree");
    await page.getByRole("option", { name: trees[0], exact: true }).click();
    await page.locator(".new-chat:not(.docked)").waitFor();
  };
  await newChatPage();
  await headerIs(["Spec Manager*", "Tests"]);
  await page.locator(".main-tab", { hasText: "Spec Manager" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Chat mode" }).click();
  await until(async () => (await view()) === "chat" && appMode() === "legacy");
  check(same(await header(), ["Spec Manager*", "Tests"]) && (await view()) === "chat" && appMode() === "legacy" && chatMode() === "spec", "on a worktree's new chat page, Chat mode: new chats start as conversations, the task's chat still a spec", {
    header: await header(),
    view: await view(),
    app: appMode(),
    chat: chatMode(),
  });
  await page.locator('.main-tab[data-view="chat"]').click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Spec mode" }).click();
  await until(async () => (await view()) === "spec" && appMode() === "spec");
  check(same(await header(), ["Spec Manager*", "Tests"]) && (await view()) === "spec" && appMode() === "spec", "and Spec mode, as specs again", { header: await header(), view: await view(), app: appMode() });

  // ---- dragged into another order, without picking one; kept after a reload. Over a task, Tests stays last.
  await drag(page.locator(".main-tab-item", { hasText: "Tests" }), page.locator(".main-tab-item", { hasText: "Spec Manager" }));
  check(same(await header(), ["Tests", "Spec Manager*"]), "on a new chat's page, Tests, dragged before Spec Manager, goes first, and isn't picked", await header());
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await newChatPage();
  await headerIs(["Tests", "Spec Manager*"]);
  check(same(await header(), ["Tests", "Spec Manager*"]), "after a reload, the tabs are in the order they were dragged into", await header());
  await page.locator(".tree .row.depth-1 .row-main").first().click();
  await headerIs(["Spec Manager*", "Tests"]);
  await drag(page.locator(".main-tab-item", { hasText: "Tests" }), page.locator(".main-tab-item", { hasText: "Spec Manager" }));
  check(same(await header(), ["Spec Manager*", "Tests"]) && chatMode() === "spec", "over a task, Tests stays last, dragged before Spec Manager or not, and isn't picked", { header: await header(), chat: chatMode() });

  // ---- the column's +: as tall as its row, wider than the header's buttons; its gray only as big as before, hovered anywhere on it
  // The task's column starts closed: its button opens it, on a new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  const plus = page.locator(".side-tabs .tab-add");
  await plus.waitFor();
  const sizes = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const add = box(document.querySelector(".side-tabs .tab-add"));
    const look = box(document.querySelector(".tab-add-look"));
    const row = box(document.querySelector(".side-tabs"));
    const toggle = box(document.querySelector('.panel-toggles .icon-button[aria-label="Side panel"]'));
    return { add: [add.width, add.height], look: [look.width, look.height], row: Math.round(row.height - 1), toggle: [toggle.width, toggle.height], top: add.top - row.top };
  });
  check(same(sizes.look, [18, 18]) && sizes.add[1] === sizes.row && sizes.add[0] > sizes.toggle[0] && sizes.add[1] > sizes.toggle[1] && sizes.top === 0, "the + is as tall as its row, wider than the Side panel button, its gray as small as before", sizes);
  const box = await plus.boundingBox();
  const gray = () => page.evaluate(() => getComputedStyle(document.querySelector(".tab-add-look")).backgroundColor);
  await page.mouse.move(box.x + 2, box.y + 2);
  const atCorner = await gray();
  await page.mouse.move(box.x + box.width + 40, box.y + box.height / 2);
  const away = await gray();
  check(atCorner !== "rgba(0, 0, 0, 0)" && away === "rgba(0, 0, 0, 0)", "hovered at its very corner, its gray shows; away, it doesn't", { atCorner, away });
  const sideTabs = () => page.evaluate(() => [...document.querySelectorAll(".side-tab")].map((t) => t.textContent + (t.classList.contains("selected") ? "*" : "")));
  const before = (await sideTabs()).length;
  await page.mouse.click(box.x + 2, box.y + 2);
  await until(async () => (await sideTabs()).length === before + 1);
  check((await sideTabs()).length === before + 1, "clicked at its corner, it opens a new tab", await sideTabs());

  // ---- the column's tabs, dragged into another order
  await page.locator(".side-new-option", { hasText: "Terminal" }).click();
  await until(async () => (await sideTabs()).includes("Terminal*"));
  const was = await sideTabs();
  const side = page.locator(".side-tab");
  await drag(side.last(), side.first());
  const now = await sideTabs();
  check(same(now, [was.at(-1), ...was.slice(0, -1)]) && now[0] === "Terminal*", "the column's last tab, dragged first, goes first, still shown", { was, now });
  await drag(side.first(), side.last());
  check(same(await sideTabs(), was), "and back", { was, now: await sideTabs() });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
