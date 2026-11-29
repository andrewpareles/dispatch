// Nothing flickers: opening or closing a chat's lines (a group of tool calls, a call's results, the
// instructions, spec mode's Full response), in a finished reply or while one streams, and showing
// another chat (a row in the same place, a task's or a branch's row, an agent's under a branch, a
// project without a folder, Chats, the new chat page and back, ⌘N, ⌃Tab, Past chats) draw nothing
// in between: each frame, once laid out, shows the panels, the chat, its content and where it's
// scrolled as they were before or as they are after. What the user opens opens where it is: the
// chat doesn't move for it. A chat keeping to its bottom does so in every frame, without macOS's
// scrollbar showing, as it does for a script's scroll. In light and dark, at a few widths, with the
// column beside the chat open and closed.
// Usage: node e2e/flicker.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "efficient-worktrees-e2e");
const WORK = path.join(TMP, "flicker");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const ALPHA = path.join(WORK, "demo-alpha");
const BETA = path.join(WORK, "demo-beta");
const FIX = path.join(WORK, "demo-alpha-fix");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

// ---- a repository with two tasks and a branch of one, a project without a folder, chats in each
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(REPO, "AGENTS.md"), "# Agents\n\nBe careful.\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "alpha", ALPHA);
git(REPO, "worktree", "add", "-qb", "beta", BETA);
git(REPO, "worktree", "add", "-qb", "alpha-fix", FIX);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-notes", name: "notes" }]));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [FIX]: ALPHA } }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy", autoApprove: true }));
const now = Date.now();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let calls = 0;
const call = (name, input, output) => ({ type: `tool-${name}`, toolCallId: `c${++calls}`, state: "output-available", input, output });
const links = [{ url: "https://example.com/a", title: "Example A" }, { url: "https://example.com/b", title: "Example B" }];
// A reply: text, three commands in a row (one line, "Ran tools"), a web search (whose results open), text.
const reply = (i) => [
  { type: "step-start" },
  { type: "text", text: `Looking into part ${i}.` },
  call("bash", { command: `npm test -- part${i}` }, { output: "ok", exitCode: 0 }),
  call("read_file", { path: "src/app.ts" }, "export const a = 1;\n"),
  call("grep", { pattern: "total" }, "src/app.ts:1"),
  { type: "text", text: `Here's part ${i}:\n\n\`\`\`ts\nexport const total = (items: number[]) => items.reduce((a, b) => a + b, ${i});\n\`\`\`\n\n- one\n- two` },
  call("web_search", { query: `part ${i}` }, links),
  { type: "text", text: "Done." },
];
const chat = (n, title, projectId, worktreePath, exchanges, extra = {}) => {
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: `${n}-u${i}`, role: "user", text: `${title}, part ${i}`, createdAt: now - 1e6 + n * 1000 + i });
    messages.push({ id: `${n}-a${i}`, role: "assistant", text: "", parts: reply(i), createdAt: now - 1e6 + n * 1000 + i });
  }
  const at = now - 1e6 + n * 1000;
  const thread = { id: id(n), projectId, worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath).replace("demo-", "") : "", title, createdAt: at, updatedAt: at, readAt: now, model: "claude-sonnet-5-5", messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
};
chat(1, "Alpha one", "p-demo", ALPHA, 8);
chat(2, "Alpha two", "p-demo", ALPHA, 2);
chat(3, "Alpha old", "p-demo", ALPHA, 1, { archivedAt: now - 1000 });
chat(4, "Beta chat", "p-demo", BETA, 5);
chat(5, "Beta short", "p-demo", BETA, 0, { messages: [{ id: "b-u", role: "user", text: "A short one", createdAt: now }, { id: "b-a", role: "assistant", text: "Short reply.", createdAt: now }] });
chat(6, "Fix agent", "p-demo", FIX, 3);
chat(7, "Notes chat", "p-notes", null, 1);
chat(8, "Loose chat", null, null, 1);
// Spec mode's: two items, and what the agent did for them under Full response.
const status = (item, state) => call("item_status", { id: item, status: state }, "Shown to the user.");
chat(9, "Spec chat", "p-demo", BETA, 0, {
  messages: [
    { id: "s-u1", role: "user", text: "[1] Add a settings page", createdAt: now },
    { id: "s-u2", role: "user", text: "[2] Write the README", createdAt: now + 1 },
    { id: "s-a", role: "assistant", text: "", createdAt: now + 2, parts: [status(1, "working"), ...reply(1), status(1, "done"), status(2, "working"), ...reply(2), ...reply(3), status(2, "done")] },
  ],
});
// A Claude Code chat in alpha, in its Past chats. Claude Code cuts a long folder's name at 200 characters and adds a hash.
const key = ALPHA.replace(/[^a-zA-Z0-9]/g, "-");
const claudeDir = path.join(HOME, ".claude", "projects", key.length > 200 ? `${key.slice(0, 200)}-1a2b3c` : key);
fs.mkdirSync(claudeDir, { recursive: true });
const stamp = new Date(now - 60_000).toISOString();
const lines = [{ type: "ai-title", aiTitle: "Style the cart" }];
for (let i = 0; i < 6; i++) {
  lines.push({ type: "user", uuid: `cu${i}`, timestamp: stamp, cwd: ALPHA, message: { role: "user", content: `style the cart, part ${i}` } });
  lines.push({ type: "assistant", uuid: `ca${i}`, timestamp: stamp, cwd: ALPHA, message: { role: "assistant", content: [{ type: "text", text: `Styled part ${i}.` }] } });
}
fs.writeFileSync(path.join(claudeDir, "11111111-2222-4333-8444-555555555555.jsonl"), lines.map((e) => JSON.stringify(e)).join("\n") + "\n");

/**
 * In the page: each frame, once it's laid out (an observer made in the frame runs after the app's),
 * what's drawn: the panels, the chat shown, its content, where it's scrolled, and the line clicked.
 */
function installRecorder() {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(" ");
  };
  const sample = () => {
    const messages = document.querySelector(".messages");
    const selected = document.querySelector(".tree .row.selected");
    return JSON.stringify({
      sidebar: rect(document.querySelector("[data-panel]#sidebar")),
      side: rect(document.querySelector("[data-panel]#side")),
      header: rect(document.querySelector(".main-header")),
      composer: rect(document.querySelector(".composer")),
      row: selected ? (selected.dataset.title ?? selected.textContent) : null,
      view: document.querySelector(".new-chat") ? "new chat" : (document.querySelector(".thread")?.dataset.title ?? (document.querySelector(".thread") ? "chat" : null)),
      first: document.querySelector(".messages-inner .message, .messages-inner .spec-text")?.textContent ?? null,
      count: document.querySelectorAll(".messages-inner .message, .messages-inner .reply, .messages-inner .spec-item").length,
      card: !!document.querySelector(".messages-inner .instructions"),
      open: document.querySelectorAll('.messages-inner [aria-expanded="true"]').length,
      content: rect(document.querySelector(".messages-inner")),
      clicked: rect(document.querySelector("[data-clicked]")),
      top: messages ? Math.round(messages.scrollTop) : null,
      gap: messages ? Math.round(messages.scrollHeight - messages.clientHeight - messages.scrollTop) : null,
    });
  };
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0";
  document.body.appendChild(probe);
  let on = false;
  let frames = [];
  const tick = () => {
    if (!on) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (on) frames.push(sample());
    });
    observer.observe(probe);
    requestAnimationFrame(tick);
  };
  window.flicker = {
    start() {
      frames = [];
      on = true;
      requestAnimationFrame(tick);
    },
    stop() {
      on = false;
      return frames.map((f) => JSON.parse(f));
    },
    /** The app's chat `title` is shown: its row is the selected one. */
    shows: (title) => document.querySelector(".tree .row.selected")?.dataset.title === title && !!document.querySelector(".thread") && !document.querySelector(".new-chat"),
  };
}

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA }).filter(
        ([name]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(name),
      ),
    ),
    timeout: 30000,
  });
  const resize = (width, height = 800) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
  await resize(1200);
  const page = await app.firstWindow();
  // Playwright makes the page light; the app's theme decides instead.
  await page.emulateMedia({ colorScheme: null });
  await page.waitForSelector(".sidebar .row");
  await page.evaluate(installRecorder);
  // Real key presses reach the app's shortcuts (before-input-event); Playwright's don't.
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(
      ({ BrowserWindow }, [keyCode, modifiers]) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      },
      [keyCode, modifiers],
    );
  const theme = async (name) => {
    await page.evaluate((t) => window.api.setTheme(t), name);
    await page.waitForFunction((t) => matchMedia("(prefers-color-scheme: dark)").matches === (t === "dark"), name);
  };

  /**
   * How much of the chat's right edge macOS's overlay scrollbar covers: none unless it shows. A
   * scrollbar that takes room always shows, so that's not looked at (null).
   */
  const scrollbar = async () => {
    const strip = await page.evaluate(() => {
      const m = document.querySelector(".messages");
      if (!m || m.scrollHeight <= m.clientHeight || m.offsetWidth !== m.clientWidth) return null;
      const r = m.getBoundingClientRect();
      return { x: Math.round(r.right - 11), y: Math.round(r.top + 4), width: 10, height: Math.round(r.height - 8) };
    });
    if (!strip) return null;
    return app.evaluate(async ({ BrowserWindow }, r) => {
      const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(r);
      const { width, height } = image.getSize();
      const pixels = image.toBitmap();
      const counts = new Map();
      for (let i = 0; i < pixels.length; i += 4) counts.set(pixels.readUInt32LE(i), (counts.get(pixels.readUInt32LE(i)) ?? 0) + 1);
      const bg = [...counts].sort((a, b) => b[1] - a[1])[0][0];
      let thumb = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const d = Math.abs(pixels[i] - (bg & 255)) + Math.abs(pixels[i + 1] - ((bg >> 8) & 255)) + Math.abs(pixels[i + 2] - ((bg >> 16) & 255));
        if (d > 40) thumb++;
      }
      return Math.round((thumb / (width * height)) * 100);
    }, strip);
  };

  /**
   * Each frame's state from before `act` until `done` holds, and a little after; and whether the
   * scrollbar showed just after `act` or a little later.
   */
  const record = async (act, done, arg = null) => {
    await page.evaluate(() => window.flicker.start());
    await sleep(120);
    await act();
    const bars = [await sleep(60).then(scrollbar)];
    await page.waitForFunction(done, arg, { timeout: 15000 }).catch(async (err) => {
      // What the window showed instead.
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(TMP, "flicker-timeout.png"), Buffer.from(png, "base64"));
      throw err;
    });
    await sleep(250);
    bars.push(await scrollbar());
    await sleep(150);
    return { frames: await page.evaluate(() => window.flicker.stop()), bars };
  };
  /** Frames that are neither the first nor the last: drawn in between. */
  const between = (frames) => {
    const first = JSON.stringify(frames[0]);
    const last = JSON.stringify(frames.at(-1));
    return frames.filter((f) => JSON.stringify(f) !== first && JSON.stringify(f) !== last);
  };
  const short = (frames) => frames.map((f) => `${f.view}/${f.row}: ${f.count} ${f.card ? "card " : ""}open ${f.open} content ${f.content} clicked ${f.clicked} top ${f.top} gap ${f.gap} side ${f.side}`);
  const noBar = (bars) => bars.every((b) => !b);

  /** Clicks the mouse in the middle of `locator`, after a moment there (so hovering changes nothing). */
  const click = async (locator) => {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(200);
    return async () => {
      await page.mouse.down();
      await page.mouse.up();
    };
  };
  /**
   * Marks the `i`th of `selector` (from the end if negative) as the one to click, and scrolls the
   * chat so it's `where`: "top" or "bottom" of the chat, or that far from the top of the view.
   */
  const pick = async (selector, i, where) => {
    await page.evaluate(
      ([selector, i, where]) => {
        document.querySelector("[data-clicked]")?.removeAttribute("data-clicked");
        const all = document.querySelectorAll(selector);
        const head = all[i < 0 ? all.length + i : i];
        head.setAttribute("data-clicked", "");
        // As the user would, but without the scrollbar showing for a while after.
        const m = document.querySelector(".messages");
        m.style.overflowY = "hidden";
        // At its bottom, where the app keeps a chat: a pixel short of its end.
        m.scrollTop = where === "bottom" ? m.scrollHeight - m.clientHeight - 1 : where === "top" ? 0 : m.scrollTop + head.getBoundingClientRect().top - m.getBoundingClientRect().top - where;
        m.style.overflowY = "";
        const box = head.getBoundingClientRect(), view = m.getBoundingClientRect();
        if (box.top < view.top || box.bottom > view.bottom) throw new Error(`${selector} ${i} isn't in view ${where === "bottom" ? "at the chat's bottom" : "there"}`);
      },
      [selector, i, where],
    );
    await sleep(300);
    return page.locator("[data-clicked]");
  };
  const openCount = () => page.evaluate(() => document.querySelectorAll('.messages-inner [aria-expanded="true"]').length);

  /** Opens and then closes the line `selector` picks, checking each frame. */
  const toggle = async (what, selector, i, where) => {
    const head = await pick(selector, i, where);
    for (const action of ["opening", "closing"]) {
      const before = await openCount();
      const { frames, bars } = await record(await click(head), (n) => document.querySelectorAll('.messages-inner [aria-expanded="true"]').length !== n, before);
      const odd = between(frames);
      const first = frames[0], last = frames.at(-1);
      check(odd.length === 0, `${action} ${what}: no frame in between`, short(odd.length ? [first, ...odd, last] : []));
      // It opens or closes where it is: above it, nothing moves.
      check(last.clicked === first.clicked, `${action} ${what}: it stays where it is`, short([first, last]));
      check(noBar(bars), `${action} ${what}: no scrollbar shows`, bars);
    }
  };

  /** Shows another chat by `act`, checking each frame, until `isShown` holds. */
  const show = async (what, act, isShown) => {
    const { frames, bars } = await record(act, isShown);
    const odd = between(frames);
    const last = frames.at(-1);
    check(odd.length === 0 && frames.length > 4, `${what}: no frame in between`, short(odd.length ? [frames[0], ...odd, last] : frames.slice(-1)));
    check(last.gap === null || last.gap <= 1 || last.view === "new chat", `${what}: at its bottom`, short([last]));
    check(noBar(bars), `${what}: no scrollbar shows`, bars);
  };
  const row = (title) => page.locator(`.tree .row[data-title="${title}"] .row-main`);
  const place = (label) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${label}")`) });
  const shown = (title) => `window.flicker.shows(${JSON.stringify(title)})`;

  /** The chats' lines at their bottom, scrolled up and at the top; showing other chats. */
  const pass = async (label) => {
    await row("Alpha one").click();
    await page.waitForFunction(shown("Alpha one"));
    await sleep(600);
    await toggle(`${label}: a group of tool calls, at the chat's bottom`, ".tool-group-head", -1, "bottom");
    await toggle(`${label}: a tool call's results, at the chat's bottom`, "button.tool-call-head", -1, "bottom");
    await toggle(`${label}: a group of tool calls, scrolled up`, ".tool-group-head", -3, 200);
    await toggle(`${label}: the instructions, at the top`, ".instructions-head", 0, "top");
    for (const [what, act, isShown] of [
      ["a chat's row in the same place", row("Alpha two"), shown("Alpha two")],
      ["a task's row", place("beta"), shown("Beta chat")],
      ["a short chat's row", row("Beta short"), shown("Beta short")],
      ["a branch's row", place("alpha-fix"), shown("Fix agent")],
      ["a chat's row from a branch", row("Alpha one"), shown("Alpha one")],
      ["an agent's row under a branch", row("Fix agent"), shown("Fix agent")],
      ["a project's row, without a folder", place("notes"), shown("Notes chat")],
      ["a chat in Chats", row("Loose chat"), shown("Loose chat")],
      ["a task's chat from Chats", row("Alpha one"), shown("Alpha one")],
      ["New chat", page.locator(".sidebar-top .row-main"), () => !!document.querySelector(".new-chat")],
      ["a chat from the new chat page", row("Alpha two"), shown("Alpha two")],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    await show(`${label}: ⌘N`, () => shortcut("N", "meta"), () => !!document.querySelector(".new-chat"));
    await show(`${label}: ⌃Tab from the new chat page`, () => shortcut("Tab", "control"), () => !document.querySelector(".new-chat"));
  };

  // ---- 1200 wide, light, the column beside the chat open
  await pass("1200, light");

  // ---- Past chats: a closed chat, and a Claude Code chat (which shows once it's read, not empty first)
  await row("Alpha one").click();
  await page.waitForFunction(shown("Alpha one"));
  for (const [what, item, isShown] of [
    ["a closed chat from Past chats", `.chat-history .menu-item[data-tab="${id(3)}"]`, shown("Alpha old")],
    ["a Claude Code chat from Past chats", '.chat-history .menu-item[data-tab^="claude:"]', () => document.querySelector(".thread")?.dataset.title === "Style the cart" && document.querySelectorAll(".messages-inner .message").length === 6],
  ]) {
    await page.click('.main-header [aria-label="Past chats"]');
    await page.locator(item).waitFor();
    await show(what, await click(page.locator(item)), isShown);
  }
  await show("a chat's row from a Claude Code chat", await click(row("Alpha one")), shown("Alpha one"));

  // ---- while a reply streams: what's opened stays where it is, and the chat keeps to its bottom otherwise
  await row("Alpha two").click();
  await page.waitForFunction(shown("Alpha two"));
  const words = Array.from({ length: 300 }, (_, i) => `w${i}`).join(" ");
  await page.fill(".composer textarea", [`/tool bash {"command":"echo one"}`, `/tool bash {"command":"echo two"}`, `/tool bash {"command":"echo ${words}"}`].join("\n"));
  await page.press(".composer textarea", "Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".messages-inner > .reply")].at(-1)?.textContent.includes("Tool result"), null, { timeout: 30000 });
  {
    const { frames } = await record(() => sleep(500), () => true);
    check(frames.length > 10 && frames.every((f) => f.gap <= 1), "while a reply streams, every frame shows the chat at its bottom", short(frames.filter((f) => f.gap > 1)));
    check(noBar([await scrollbar()]), "while a reply streams: no scrollbar shows");
    // It moves as the reply streams: clicked where it is.
    await page.evaluate(() => {
      document.querySelector("[data-clicked]")?.removeAttribute("data-clicked");
      [...document.querySelectorAll(".messages-inner > .reply")].at(-1).querySelector(".tool-group-head").setAttribute("data-clicked", "");
    });
    const opening = await record(
      () => page.evaluate(() => document.querySelector("[data-clicked]").click()),
      () => document.querySelector("[data-clicked]").getAttribute("aria-expanded") === "true",
    );
    const at = opening.frames.findIndex((f) => f.open !== opening.frames[0].open);
    const after = opening.frames.slice(at);
    check(at > 0 && after.every((f) => f.open === after[0].open), "opening a group of tool calls while a reply streams: it opens once", short(opening.frames));
    check(after.every((f) => f.clicked === opening.frames[at - 1].clicked), "opening a group of tool calls while a reply streams: it stays where it is", short(opening.frames.slice(at - 1)));
    check(noBar(opening.bars), "opening a group of tool calls while a reply streams: no scrollbar shows", opening.bars);
  }
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 60000 });

  // ---- spec mode: Full response, and a group of tool calls in it
  await page.click('.mode-toggle-item:text-is("Spec")');
  await show("a spec's row", await click(row("Spec chat")), () => !!document.querySelector(".spec-full"));
  await toggle("Full response", ".spec-full > .tool-group-head", 0, 60);
  await (await pick(".spec-full > .tool-group-head", -1, 60)).click();
  await page.waitForFunction(() => document.querySelector(".spec-full[data-state=open]"));
  // The first: Full response scrolls past a height, and with both items' work in it, the last is out of its view.
  await toggle("a group of tool calls in Full response", ".spec-full .tool-group .tool-group-head", 0, "bottom");
  await show("another chat's row, in spec mode", await click(row("Alpha one")), shown("Alpha one"));
  await page.click('.mode-toggle-item:text-is("Legacy")');

  // ---- 900 wide, dark, the column beside the chat open; then 1600 wide, light, closed
  await resize(900);
  await theme("dark");
  await sleep(400);
  await pass("900, dark");
  await resize(1600);
  await theme("light");
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });
  await sleep(400);
  await pass("1600, light, no side column");

  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
