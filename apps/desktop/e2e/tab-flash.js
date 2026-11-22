// Pressing a tab shows its chat at once, at its bottom, and letting go changes nothing: no frame
// shows the chat's top, or nothing while the first chat's view draws.
// Usage: node e2e/tab-flash.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "efficient-worktrees-e2e");
const WORK = path.join(TMP, "tab-flash");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop-repo");
const FRONT = path.join(WORK, "shop-front");
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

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
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
fs.mkdirSync(path.join(DATA, "threads"));
const reply = (i) => `Step ${i}: here's the change.\n\n\`\`\`ts\nexport function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0) + ${i};\n}\n\`\`\`\n\n- one\n- two\n- three`;
const chat = (title, createdAt) => {
  const id = randomUUID();
  const messages = [];
  for (let i = 0; i < 12; i++) {
    messages.push({ id: randomUUID(), role: "user", text: `${title}, part ${i}`, createdAt: createdAt + i });
    messages.push({ id: randomUUID(), role: "assistant", text: reply(i), createdAt: createdAt + i });
  }
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-shop", worktreePath: FRONT, worktreeLabel: "storefront", title, createdAt, updatedAt: createdAt + 20, readAt: Date.now(), messages }));
};
chat("Write the long description of every product in the store's catalog", 500);
chat("Plan the store", 1000);
chat("Fix the cart", 2000);
const claudeDir = path.join(HOME, ".claude", "projects", FRONT.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(claudeDir, { recursive: true });
const stamp = new Date(Date.now() - 60_000).toISOString();
const lines = [{ type: "ai-title", aiTitle: "Style the cart" }];
for (let i = 0; i < 12; i++) {
  lines.push({ type: "user", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "user", content: `style the cart, part ${i}` } });
  lines.push({ type: "assistant", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "assistant", content: [{ type: "text", text: reply(i) }] } });
}
fs.writeFileSync(path.join(claudeDir, `${randomUUID()}.jsonl`), lines.map((e) => JSON.stringify(e)).join("\n") + "\n");

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const page = await app.firstWindow();
  await page.waitForSelector(".sidebar .row");
  // The column beside the chat starts open; these checks are about the chat's tabs at full width.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });
  const shot = async (name) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  await page.locator(".tree .row", { hasText: "storefront" }).click();
  await page.locator(".chat-tab").nth(3).waitFor({ timeout: 15000 });
  await sleep(1500);

  // Each frame, what's shown, kept when it changes.
  await page.evaluate(() => {
    window.frames_ = [];
    window.mark_ = (name) => window.frames_.push({ t: performance.now(), mark: name });
    let last = "";
    const digest = () => {
      const msgs = document.querySelector(".messages");
      const inner = document.querySelector(".messages-inner");
      return JSON.stringify({
        selected: document.querySelector(".chat-tab.selected .label")?.textContent,
        active: document.querySelector('.chat-tab-main[data-state="active"] .label')?.textContent,
        view: document.querySelector(".agent-continue") ? "agent" : document.querySelector(".thread") ? "thread" : document.querySelector(".new-chat") ? "new" : "?",
        first: inner?.querySelector(".message")?.textContent?.slice(0, 30),
        count: inner?.querySelectorAll(".message, .reply").length,
        top: msgs ? Math.round(msgs.scrollTop) : null,
        bottom: msgs ? Math.round(msgs.scrollHeight - msgs.clientHeight) : null,
        height: msgs?.scrollHeight,
        focus: document.activeElement?.className || document.activeElement?.tagName,
      });
    };
    const tick = () => {
      const now = digest();
      if (now !== last) window.frames_.push({ t: performance.now(), state: now });
      last = now;
      requestAnimationFrame(tick);
    };
    tick();
  });

  for (const [i, title] of ["Fix the cart", "Style the cart", "Plan the store", "Style the cart", "Fix the cart"].entries()) {
    const box = await page.locator(".chat-tab", { has: page.locator(`.label:text-is("${title}")`) }).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(300);
    await page.evaluate(() => (window.frames_ = [], window.mark_("down")));
    await page.mouse.down();
    await sleep(40);
    await shot(`${i}-a-down-40ms`);
    await sleep(500);
    await shot(`${i}-b-down-held`);
    await page.evaluate(() => window.mark_("up"));
    await page.mouse.up();
    await sleep(40);
    await shot(`${i}-c-up-40ms`);
    await sleep(500);
    await shot(`${i}-d-up-later`);
    const frames = await page.evaluate(() => window.frames_);
    const shown = frames.filter((f) => f.state).map((f) => JSON.parse(f.state));
    const first = title === "Style the cart" ? "style the cart, part 0" : `${title}, part 0`;
    const right = (s) => s.selected === title && s.first === first && s.count === 24 && s.height > 0 && s.bottom - s.top <= 2;
    const ups = frames.findIndex((f) => f.mark === "up");
    check(
      shown.length > 0 && shown.every(right) && frames.slice(ups + 1).every((f) => !f.state),
      `pressing "${title}" (${i + 1}) shows it at its bottom from the first frame, and letting go changes nothing`,
      frames.map((f) => (f.mark ? `-- ${f.mark}` : `${Math.round(f.t - frames[0].t)}ms ${f.state}`)),
    );
  }

  // ---- the ×: in room of its own, kept while it's hidden, with no fade over the title
  const LONG = "Write the long description of every product in the store's catalog";
  const tabOf = (title) => page.locator(".chat-tab", { has: page.locator(`.label:text-is("${title}")`) });
  const look = (title) =>
    tabOf(title).evaluate((tab) => {
      const label = tab.querySelector(".label");
      const close = tab.querySelector(".chat-tab-close");
      return {
        width: Math.round(tab.getBoundingClientRect().width),
        labelRight: Math.round(label.getBoundingClientRect().right),
        closeLeft: Math.round(close.getBoundingClientRect().left),
        shown: getComputedStyle(close).visibility,
        mask: getComputedStyle(tab.querySelector(".chat-tab-main")).maskImage,
        cut: label.scrollWidth > label.clientWidth,
      };
    });
  for (const title of [LONG, "Plan the store"]) {
    await page.mouse.move(700, 500);
    await sleep(200);
    const before = await look(title);
    await tabOf(title).hover();
    await sleep(200);
    const hovered = await look(title);
    if (PREFIX) {
      const rect = await page.locator(".chat-tab-list").boundingBox();
      const png = await app.evaluate(async ({ BrowserWindow }, r) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(r)).toPNG().toString("base64"), {
        x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height),
      });
      fs.writeFileSync(path.join(OUT, `${PREFIX}-hover-${title === LONG ? "long" : "short"}.png`), Buffer.from(png, "base64"));
    }
    check(before.shown === "hidden" && hovered.shown === "visible", `"${title}": its × shows on hover`, { before, hovered });
    check(hovered.mask === "none" && hovered.labelRight <= hovered.closeLeft, `"${title}": no fade; the title stops before the ×`, hovered);
    check(before.width === hovered.width && before.labelRight === hovered.labelRight, `"${title}": the ×'s room is kept while it's hidden, so nothing moves`, { before, hovered });
  }
  check((await look(LONG)).cut, "a long title ends in an ellipsis, before the ×'s room");

  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
