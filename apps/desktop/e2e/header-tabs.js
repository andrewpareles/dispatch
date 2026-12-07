// The chat's header's tabs and the column's: a chat's a spec to begin with, its header Spec and Tests, side by side at the
// left; the Spec tab's right-click menu's View Chat (and nowhere else's) shows its Chat tab (the chat's mode), which has an
// × that hides it again;
// tabs are dragged into another order, in the header (kept after a reload) and in the column, without picking a mode; the
// column's + is as tall as its row, all of it hovered and clicked, its gray as small as before. Replies come from the mock
// model (--mock-ai).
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

  // ---- a new chat's page, then the chat: a spec, its header Spec and Tests, side by side at the left
  check(same(await header(), ["Spec*", "Tests"]), "a new chat's page: Spec and Tests, not Chat", await header());
  await page.locator(".new-chat textarea").fill("make a video");
  await page.locator(".new-chat textarea").press("Enter");
  await page.waitForSelector(".messages:not([hidden]) .spec-item", { timeout: 20000 });
  check(same(await header(), ["Spec*", "Tests"]) && chatMode() === "spec" && appMode() === undefined, "the chat's a spec, with Spec and Tests", {
    header: await header(),
    chat: chatMode(),
    app: appMode(),
  });
  const placed = await page.evaluate(() => {
    const [spec, tests] = [...document.querySelectorAll(".main-header .main-tab-item")].map((t) => t.getBoundingClientRect());
    const header = document.querySelector(".main-header").getBoundingClientRect();
    return { gap: Math.round(tests.left - spec.right), fromLeft: Math.round(spec.left - header.left), spaceAfter: Math.round(header.right - tests.right) };
  });
  check(placed.gap === 0 && placed.fromLeft < 20 && placed.spaceAfter > 300, "Tests is beside Spec, at the header's left", placed);

  // ---- View Chat, from the Spec tab's right-click menu only: Chat shows, with an ×, picked (the chat's mode); not the app's
  await space.click({ button: "right" });
  await page.waitForTimeout(200);
  const elsewhere = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  await page.locator(".main-tab", { hasText: "Tests" }).click({ button: "right" });
  await page.waitForTimeout(200);
  const onTests = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  check(elsewhere === 0 && onTests === 0, "right-clicking the header's space, or Tests: no menu", { elsewhere, onTests });
  await page.locator(".main-tab", { hasText: "Spec" }).click({ button: "right" });
  check(same(await menuItems(), ["View Chat"]), "right-clicking Spec: View Chat", await menuItems());
  await page.locator(".menu .menu-item", { hasText: "View Chat" }).click();
  await headerIs(["Chat*×", "Spec", "Tests"]);
  await until(() => chatMode() === "legacy");
  check(
    same(await header(), ["Chat*×", "Spec", "Tests"]) && chatMode() === "legacy" && appMode() === undefined && (await page.locator(".messages:not([hidden]) .message").count()) > 0,
    "View Chat shows the Chat tab, with an ×, as the chat (its mode), not new chats'",
    { header: await header(), chat: chatMode(), app: appMode() },
  );
  await page.locator(".main-tab", { hasText: "Spec" }).click({ button: "right" });
  await page.waitForTimeout(200);
  check((await page.locator(".menu .menu-item").count()) === 0, "with Chat shown, Spec has no menu", await menuItems());
  await page.keyboard.press("Escape");

  // ---- Spec picked: Chat stays, till its × closes it
  await page.locator(".main-tab", { hasText: "Spec" }).click();
  await headerIs(["Chat×", "Spec*", "Tests"]);
  await until(() => chatMode() === "spec");
  check(same(await header(), ["Chat×", "Spec*", "Tests"]) && chatMode() === "spec", "Spec, picked, keeps the Chat tab", { header: await header(), chat: chatMode() });
  const close = page.locator('.main-tab-close[aria-label="Close Chat"]');
  const xGray = () => close.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.mouse.move(5, 790);
  const idle = { shown: await close.isVisible(), gray: await xGray() };
  await page.locator(".main-tab", { hasText: "Chat" }).hover();
  const onTab = { shown: await close.isVisible(), gray: await xGray() };
  await close.hover();
  const onX = await xGray();
  check(
    idle.shown && onTab.shown && idle.gray === "rgba(0, 0, 0, 0)" && onTab.gray === idle.gray && onX !== idle.gray,
    "its × is always there, the tab pointed at or not; its gray shows only when it's pointed at itself",
    { idle, onTab, onX },
  );
  await close.click();
  await headerIs(["Spec*", "Tests"]);
  check(same(await header(), ["Spec*", "Tests"]) && chatMode() === "spec", "its × closes it", { header: await header(), chat: chatMode() });

  // ---- closed while it's what's shown: Spec shows, and is the chat's mode
  await page.locator(".main-tab", { hasText: "Spec" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "View Chat" }).click();
  await until(() => chatMode() === "legacy");
  await page.locator(".main-tab-item", { hasText: "Chat" }).hover();
  await close.click();
  await headerIs(["Spec*", "Tests"]);
  await until(() => chatMode() === "spec");
  check(
    same(await header(), ["Spec*", "Tests"]) && chatMode() === "spec" && (await page.locator(".messages:not([hidden]) .spec-item").count()) === 1,
    "View Chat from Spec again; Chat closed while shown, the spec shows",
    { header: await header(), chat: chatMode() },
  );

  // ---- dragged into another order, without picking one; kept after a reload
  await drag(page.locator(".main-tab-item", { hasText: "Tests" }), page.locator(".main-tab-item", { hasText: "Spec" }));
  check(same(await header(), ["Tests", "Spec*"]) && chatMode() === "spec", "Tests, dragged before Spec, goes there, and isn't picked", { header: await header(), chat: chatMode() });
  await page.locator(".main-tab", { hasText: "Spec" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "View Chat" }).click();
  await headerIs(["Chat*×", "Tests", "Spec"]);
  await drag(page.locator(".main-tab-item", { hasText: "Spec" }), page.locator(".main-tab-item", { hasText: "Chat" }));
  await until(() => chatMode() === "legacy");
  check(same(await header(), ["Spec", "Chat*×", "Tests"]) && chatMode() === "legacy", "Spec, dragged before Chat, isn't picked (the chat stays a chat)", {
    header: await header(),
    chat: chatMode(),
  });
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await page.locator(".tree .row.depth-1 .row-main").first().click();
  await headerIs(["Spec", "Chat*×", "Tests"]);
  check(same(await header(), ["Spec", "Chat*×", "Tests"]), "after a reload, the tabs are in the order they were dragged into", await header());
  await page.locator(".main-tab-item", { hasText: "Chat" }).hover();
  await close.click();
  await headerIs(["Spec*", "Tests"]);

  // ---- the column's +: as tall as its row, wider than the header's buttons; its gray only as big as before, hovered anywhere on it
  const plus = page.locator(".side-tabs .tab-add");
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
