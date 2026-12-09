// Nothing flickers: opening or closing a chat's lines (a group of tool calls, a call's results, the
// instructions), in a finished reply or while one streams, and showing another chat (a spec, a
// task's row, an agent's tab over its task's chat (in its worktree, or on a branch: agents have no rows), a
// project without a folder, Chats, the project's Kanban (New chat, ⌘N) and back, a worktree's
// new chat page, ⌃Tab, Past chats) draw nothing
// in between: each frame, once laid out, shows the panels, the sidebar's rows, the header's tabs, the chat, its
// content and where it's scrolled, and the column beside it, as they were before or as they are
// after. So do a chat's Chat and Tests tabs (another agent's too, and Refresh, which goes to the
// spec with its item in it), Legacy and Spec, closing or deleting the chat shown (its row's ⋯, an agent's
// tab's ×, ⌘W) or its new chat page, each kind of tab beside the chat chosen, shown, and closed (its × and
// ⌘W), a file's tab closed, chats of hundreds of messages, and what's made: a new worktree's page,
// its chat sent and the worktree made, a worktree picked for a new chat, a project, one from its
// folder; and archiving or deleting the worktree shown. What the user opens opens where it is: the
// chat doesn't move for it. A chat keeping to its bottom does so in every frame, without macOS's
// scrollbar showing, as it does for a script's scroll. In light and dark, at a few widths, with the
// column beside the chat open and closed (each task's own, and each chat's outside one: opened in each).
// Usage: node e2e/flicker.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "flicker");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const ALPHA = path.join(WORK, "demo-alpha");
const BETA = path.join(WORK, "demo-beta");
const FIX = path.join(WORK, "demo-alpha-fix");
const GAMMA = path.join(WORK, "demo-gamma");
const DELTA = path.join(WORK, "demo-delta");
// The spec's: a task of its own, its mode its own (an agent's, another chat in a task's worktree, is its task's).
const SPECS = path.join(WORK, "demo-specs");
const ADDED = path.join(WORK, "added");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

// ---- a repository with two tasks and a branch of one, a project without a folder, chats in each
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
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
// Gamma's chats are long ones; delta's are closed and deleted.
git(REPO, "worktree", "add", "-qb", "gamma", GAMMA);
git(REPO, "worktree", "add", "-qb", "delta", DELTA);
git(REPO, "worktree", "add", "-qb", "specs", SPECS);
// Alpha's tests, as its agent recorded them, a group among them: its chats' Tests tab; and gamma's, which git leaves out of its changes.
for (const tree of [ALPHA, GAMMA]) {
  fs.mkdirSync(path.join(tree, ".void"));
  if (tree === GAMMA) fs.writeFileSync(path.join(tree, ".void", ".gitignore"), ".gitignore\ntests.json\ntest-state.json\n");
  fs.writeFileSync(
    path.join(tree, ".void", "tests.json"),
    JSON.stringify({ unit: { description: "Unit tests", files: ["README.md"] }, e2e: { description: "End to end", suites: { sidebar: { description: "The sidebar", files: ["AGENTS.md"] } } } }),
  );
  fs.writeFileSync(path.join(tree, ".void", "test-state.json"), JSON.stringify({ unit: { state: "passed" }, "e2e/sidebar": { state: "failed", message: "It broke." } }));
}
// A repository to add as a project, from its folder.
fs.mkdirSync(ADDED);
fs.writeFileSync(path.join(ADDED, "README.md"), "# Added\n");
git(ADDED, "init", "-qb", "main");
git(ADDED, "add", ".");
git(ADDED, "commit", "-qm", "init");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-notes", name: "notes" }]));
// Its worktrees are where Dispatch makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [FIX]: ALPHA } }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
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
  // Each a conversation (Chat), its own mode; new chats start as specs.
  const thread = { id: id(n), projectId, worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath).replace("demo-", "") : "", title, createdAt: at, updatedAt: at, readAt: now, model: "claude-sonnet-5-5", mode: "legacy", messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
};
chat(1, "Alpha one", "p-demo", ALPHA, 8);
chat(2, "Alpha two", "p-demo", ALPHA, 2);
chat(3, "Alpha old", "p-demo", ALPHA, 1, { archivedAt: now - 1000 });
chat(4, "Beta chat", "p-demo", BETA, 5);
chat(5, "Beta short", "p-demo", BETA, 0, { messages: [{ id: "b-u", role: "user", text: "A short one", createdAt: now }, { id: "b-a", role: "assistant", text: "Short reply.", createdAt: now }] });
chat(6, "Fix agent", "p-demo", FIX, 3);
chat(7, "Notes chat", "p-notes", null, 1);
chat(17, "Notes two", "p-notes", null, 1);
chat(8, "Loose chat", null, null, 1);
// Spec mode's: two items, and what the agent did for them.
const status = (item, state) => call("item_status", { id: item, status: state }, "Shown to the user.");
chat(9, "Spec chat", "p-demo", SPECS, 0, {
  messages: [
    { id: "s-u1", role: "user", text: "[text 1] Add a settings page", createdAt: now },
    { id: "s-u2", role: "user", text: "[text 2] Write the README", createdAt: now + 1 },
    { id: "s-a", role: "assistant", text: "", createdAt: now + 2, parts: [status(1, "in_progress"), ...reply(1), status(1, "done"), status(2, "in_progress"), ...reply(2), ...reply(3), status(2, "done")] },
  ],
});
// Chats of 400 messages; chats to close (and open again), and one to delete in each pass.
chat(10, "Heavy one", "p-demo", GAMMA, 200);
chat(11, "Heavy two", "p-demo", GAMMA, 200);
chat(12, "Delta one", "p-demo", DELTA, 2);
chat(13, "Delta two", "p-demo", DELTA, 2);
for (const n of [1, 2, 3]) chat(13 + n, `Doomed ${n}`, "p-demo", DELTA, 1);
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
  const hash = (text) => {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return h;
  };
  const sample = () => {
    // What's shown: a chat's kept under its Tests tab, hidden.
    const messages = document.querySelector(".messages:not([hidden])");
    const inner = messages?.querySelector(".messages-inner");
    const selected = document.querySelector(".tree .row.selected");
    const said = inner ? [...inner.querySelectorAll(".message")].at(-1) : null;
    // The column beside the chat: its tabs, the one in front starred, and its view: what it is, how many elements make it (colors are spans), its words.
    const view = document.querySelector(".side-body")?.firstElementChild;
    const page = document.querySelector(".new-chat");
    return JSON.stringify({
      sidebar: rect(document.querySelector("[data-panel]#sidebar")),
      side: rect(document.querySelector("[data-panel]#side")),
      header: rect(document.querySelector(".main-header")),
      composer: rect(document.querySelector(".composer")),
      row: selected ? (selected.dataset.title ?? selected.textContent) : null,
      rows: [...document.querySelectorAll(".tree .row")].map((r) => r.querySelector(".label")?.textContent ?? "…").join("|"),
      view: page ? "new chat" : (document.querySelector(".thread")?.dataset.title ?? (document.querySelector(".thread") ? "chat" : null)),
      first: inner?.querySelector(".message, .spec-text")?.textContent ?? null,
      said: said?.textContent ?? null,
      count: inner?.querySelectorAll(".message, .reply, .spec-item, .test-suite, .tests-refresh, .tests-summary").length ?? 0,
      tab: document.querySelector(".main-tab[data-state=active], .main-tab[aria-selected=true]")?.textContent ?? null,
      // The header's tabs over the chat: a task's agents', which have no rows, among them.
      heads: [...document.querySelectorAll(".main-header .main-tab .label")].map((l) => l.textContent).join(" "),
      card: !!inner?.querySelector(".instructions"),
      open: inner?.querySelectorAll('[aria-expanded="true"]').length ?? 0,
      content: rect(inner),
      clicked: rect(document.querySelector("[data-clicked]")),
      top: messages ? Math.round(messages.scrollTop) : null,
      gap: messages ? Math.round(messages.scrollHeight - messages.clientHeight - messages.scrollTop) : null,
      tabs: [...document.querySelectorAll(".side-tab")].map((t) => `${t.querySelector(".label")?.textContent}${t.classList.contains("selected") ? "*" : ""}`).join(" "),
      sideView: view ? `${view.className} ${view.querySelectorAll("*").length} ${hash(view.textContent)}` : null,
      // Whether it shows no words at all; a terminal, whether it's drawn to the width it's shown at.
      sideBlank: view ? !view.textContent.trim() : null,
      sideFits: view?.classList.contains("terminal-view") ? view.querySelector(".xterm-screen").getBoundingClientRect().width <= view.getBoundingClientRect().width : null,
      // The new chat page's: where it goes, what's typed, the other agents' chats it suggests.
      page: page ? `${[...page.querySelectorAll(".pill .pill-label")].map((p) => p.textContent).join(" · ")} "${page.querySelector("textarea")?.value}" ${page.querySelectorAll(".new-chat-agent").length}` : null,
      // What's being made's page, there at once, quiet until it's made: its title.
      pending: document.querySelector(".page-pending .bar-title")?.textContent ?? null,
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
    /**
     * An app's chat is shown: its row `row` the selected one (its task's, for an agent, whose rows stand for theirs), and over it
     * its tab `view` (an agent's: `agent:` and its key), or with none given, no agent's (its task's own chat's).
     */
    shows: (row, view = null) => {
      const on = document.querySelector(".main-header .main-tab-item.selected .main-tab")?.dataset.view ?? "";
      return document.querySelector(".tree .row.selected")?.dataset.title === row && (view === null ? !on.startsWith("agent:") : on === view) && !!document.querySelector(".thread") && !document.querySelector(".new-chat");
    },
  };
}

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA }).filter(
        ([name]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(name),
      ),
    ),
    timeout: 30000,
  });
  const resize = (width, height = 800) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
  const page = await app.firstWindow();
  // What goes wrong in the main process, and the window's page crashing or closing, as they happen.
  let closing = false;
  app.process().stderr.on("data", (d) => /error|crash|fatal/i.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  page.on("crash", () => console.log("  [the window's page crashed]"));
  page.on("close", () => closing || console.log("  [the window's page closed]"));
  await resize(1200);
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
      const m = document.querySelector(".messages:not([hidden])");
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
   * Each frame's state from before `act` until `done` holds (given `arg`, or a [done, arg] pair: the
   * page's rules evaluate no strings), and a little after; and whether the scrollbar showed just
   * after `act` or a little later.
   */
  const record = async (act, done, arg = null) => {
    if (Array.isArray(done)) [done, arg] = done;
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
  const short = (frames) =>
    frames.map(
      (f) =>
        `${f.view}/${f.row} ${f.tab} {${f.heads}}: ${f.count} ${f.card ? "card " : ""}open ${f.open} said ${f.said?.slice(0, 24)} content ${f.content} clicked ${f.clicked} top ${f.top} gap ${f.gap} side ${f.side} [${f.tabs}] ${f.sideView}${f.sideBlank ? " (blank)" : ""}${f.sideFits === false ? " (too wide)" : ""}${f.page ? ` page ${f.page}` : ""} rows …${f.rows.slice(-60)}`,
    );
  const noBar = (bars) => bars.every((b) => !b);

  /** Clicks the mouse in the middle of `locator` (scrolled into view, as a tab in a row of them may need), after a moment there (so hovering changes nothing). */
  const click = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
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
        const m = document.querySelector(".messages:not([hidden])");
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

  /** Shows another chat by `act`, checking each frame, until `isShown` holds; at its bottom, unless the chat's to stay where it's scrolled. */
  const show = async (what, act, isShown, { bottom = true } = {}) => {
    const { frames, bars } = await record(act, isShown);
    const odd = between(frames);
    const last = frames.at(-1);
    check(odd.length === 0 && frames.length > 4, `${what}: no frame in between`, short(odd.length ? [frames[0], ...odd, last] : frames.slice(-1)));
    if (bottom) check(last.gap === null || last.gap <= 1 || last.view === "new chat", `${what}: at its bottom`, short([last]));
    check(noBar(bars), `${what}: no scrollbar shows`, bars);
    return frames;
  };
  /**
   * As `show`, for what goes on arriving once it's shown (a shell's first lines, a reply streaming
   * in): each frame is as before, or, from the first that isn't, as after but for `changing`; and
   * a chat, from then on, at its bottom in every frame. What's being made (`pending`, its title) shows
   * its page at once, quiet until it's made: frames of that page alone may come between.
   */
  const arrive = async (what, act, isShown, changing, pending = null) => {
    const { frames, bars } = await record(act, isShown);
    const strip = (f) => JSON.stringify({ ...f, ...Object.fromEntries(changing.map((k) => [k, null])) });
    const first = JSON.stringify(frames[0]);
    let at = frames.findIndex((f) => JSON.stringify(f) !== first);
    while (pending && at > 0 && at < frames.length - 1 && frames[at].pending === pending) at++;
    const after = at > 0 ? frames.slice(at) : [];
    const odd = after.filter((f) => strip(f) !== strip(frames.at(-1)));
    check(after.length > 0 && odd.length === 0, `${what}: no frame in between`, short(odd.length ? [frames[0], ...odd, frames.at(-1)] : frames.slice(-1)));
    check(after.every((f) => f.gap === null || f.gap <= 1), `${what}: at its bottom in every frame`, short(after.filter((f) => f.gap > 1)));
    check(noBar(bars), `${what}: no scrollbar shows`, bars);
  };
  /** Opens the ⋯ menu of the row of the chat `title`. */
  const more = async (title) => {
    const chatRow = page.locator(`.tree .row[data-title="${title}"]`);
    await chatRow.hover();
    await chatRow.locator('button[aria-label="More"]').click();
    await page.locator("[role=menu]").waitFor();
  };
  const menuItem = (name) => page.locator("[role=menu] [role=menuitem]", { hasText: name });
  const row = (title) => page.locator(`.tree .row[data-title="${title}"] .row-main`);
  /** A row by its name: a project's, or a task's (its worktree's), its chat's. */
  const place = (label) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${label}")`) });
  // A task's agents (its other chats, and its branch's first) have no rows: each is a tab over its chat, its task's row the one
  // selected while it shows. Each by its tab's key (its chat's, or its branch's folder), as their names, Agent 1 and on, change as
  // chats before them close and open again.
  const AGENTS = {
    "Alpha two": ["Alpha one", `agent:${id(2)}`],
    "Alpha old": ["Alpha one", `agent:${id(3)}`],
    "Fix agent": ["Alpha one", `agent:${FIX}`],
    "Beta short": ["Beta chat", `agent:${id(5)}`],
    "Heavy two": ["Heavy one", `agent:${id(11)}`],
    "Delta two": ["Delta one", `agent:${id(13)}`],
    ...Object.fromEntries([1, 2, 3].map((n) => [`Doomed ${n}`, ["Delta one", `agent:${id(13 + n)}`]])),
  };
  /** An agent's tab over its task's chat. */
  const agentTab = (title) => page.locator(`.main-header .main-tab[data-view="${AGENTS[title][1]}"]`);
  const shown = (title) => [([row, view]) => window.flicker.shows(row, view), AGENTS[title] ?? [title, null]];
  /** Shows the chat `title`, unrecorded: by its row; an agent's, its task's row, then its tab. */
  const open = async (title) => {
    const agent = AGENTS[title];
    if (agent) {
      await row(agent[0]).click();
      await page.waitForFunction(...shown(agent[0]));
      await agentTab(title).click();
    } else await row(title).click();
    await page.waitForFunction(...shown(title));
  };
  // A header tab by its name; Chat, the chat's tab showing it as a conversation (an app chat's is named Spec Manager either way).
  const tabButton = (name) => (name === "Chat" ? page.locator('.main-header .main-tab[data-view="chat"]') : page.locator(".main-header .main-tab", { hasText: name }));
  /** The Kanban shows (New chat's, ⌘N's): the project's new chat page. */
  const kanban = () => !!document.querySelector(".kanban .new-chat");
  /** A worktree's new chat page, from the project's Kanban: picked in its box's Worktree picker. */
  const pickWorktree = async (tree) => {
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.locator(".select-menu [role=option]").first().waitFor();
    await page.locator(".select-menu [role=option]", { hasText: new RegExp(`^${tree}$`) }).click();
    await page.waitForFunction((tree) => !document.querySelector(".select-menu") && document.querySelector('.new-chat:not(.docked) button[aria-label="Worktree"]')?.textContent === tree, tree);
    await sleep(300);
  };

  // The chat mode: its tab's right-click menu (Spec Manager's, showing it as a spec or a conversation) open, Chat mode or Spec
  // mode in it.
  const mode = async (name) => {
    await page.locator(".main-header .main-tab").first().click({ button: "right" });
    return page.locator(".menu .menu-item", { hasText: name === "Legacy" ? "Chat mode" : "Spec mode" });
  };
  /** The chat shown in `name` mode ("Legacy" or "Spec") before what's recorded: switched to it, unrecorded, if it isn't. */
  const inMode = async (name) => {
    const spec = name === "Spec";
    if ((await page.locator(".main-header .main-tab").first().getAttribute("data-view")) === (spec ? "spec" : "chat")) return;
    await (await mode(name)).click();
    await page.waitForFunction((spec) => document.querySelector(".main-header .main-tab")?.dataset.view === (spec ? "spec" : "chat"), spec);
    await sleep(300);
  };
  const testsShown = (count) => [(n) => document.querySelectorAll(".tests-view .test-suite").length === n && !!document.querySelector(".tests-view .tests-refresh"), count];

  // What each kind of tab beside the chat shows, once it's drawn: a terminal, its shell's lines.
  const KINDS = [["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["browser", "Browser"], ["pr", "PR"], ["ci", "CI"]];
  const VIEWS = { changes: ".review .review-lines > *", files: ".files .file-tree .file-node", terminal: ".terminal-view .xterm-rows", browser: ".browser-view .browser-viewport .empty-state", pr: ".pr-choose .pr-choose-input", ci: ".ci, > .empty-state" };
  const front = (kind) => [
    ([kind, view]) =>
      document.querySelector(".side-tab.selected")?.dataset.sideTab === kind &&
      view.split(", ").some((v) => document.querySelector(`.side-body ${v}`)) &&
      (kind !== "terminal" || document.querySelector(".side-body .xterm-rows").textContent.trim().length > 0),
    [kind, VIEWS[kind]],
  ];
  const sideTab = (kind) => page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-main`);

  /**
   * The column beside a chat: each kind of tab chosen in a new tab (a shell starting the first
   * time: its lines come as it prints them), each shown again, files opened from the tree and their
   * tabs closed, each tab closed, the last leaving a new tab.
   */
  const sideTabs = async (label, firstTime) => {
    await open("Alpha two");
    await sleep(300);
    for (const [i, [kind, name]] of KINDS.entries()) {
      // The first in the chat's lone new tab; the others each in one added after it.
      if (i > 0) {
        await show(
          `${label}: a new tab beside the chat (+)`,
          await click(page.locator('.side-tabs button[aria-label="New tab"]')),
          [(n) => document.querySelectorAll(".side-tab").length === n && !!document.querySelector(".side-tab.selected[data-side-tab=new]") && !!document.querySelector(".side-body .side-new"), i + 1],
        );
      }
      const choose = await click(page.locator(`.side-new-option:has-text("${name}")`));
      // A shell starting prints its lines as it can. One shown at a width it wasn't at redraws its line for it: drawn there whole from the first frame, then the shell's.
      if (kind === "terminal") await arrive(`${label}: a new tab's Terminal, ${firstTime ? "its shell starting" : "at a width it wasn't at"}`, choose, front(kind), firstTime ? ["sideView", "sideBlank"] : ["sideView"]);
      else await show(`${label}: a new tab's ${name}`, choose, front(kind));
    }
    for (const [kind, name] of KINDS) await show(`${label}: the ${name} tab beside the chat`, await click(sideTab(kind)), front(kind));
    // Files: two opened from the tree; the one in front closed by its ×, the other then by ⌘W (the column has the focus).
    await (await click(sideTab("files")))();
    await page.waitForFunction(...front("files"));
    const editing = (file) => [(file) => document.querySelector(".file-tab.selected .label")?.textContent === file && !!document.querySelector(".file-editor .cm-content .cm-line"), file];
    for (const file of ["README.md", "AGENTS.md"]) await show(`${label}: ${file}, opened from the tree beside the chat`, await click(page.locator(`.file-node[data-path="${file}"]`)), editing(file));
    const closed = (file) => !document.querySelector('[aria-label="Close AGENTS.md"]') && document.querySelector(".file-tab.selected .label")?.textContent === file && !!document.querySelector(".file-editor .cm-content .cm-line");
    await show(`${label}: the file in front's ×, the one before it in front`, await click(page.locator('.file-tab button[aria-label="Close AGENTS.md"]')), [closed, "README.md"]);
    await show(`${label}: ⌘W, on the file in front`, () => shortcut("W", "meta"), () => !document.querySelector(".file-tab") && !!document.querySelector(".file-editor-pane .empty-state"));
    // Each tab closed while it's in front: its × (the browser's, ⌘W), the one after it in front; the last, a new tab in its place.
    await (await click(sideTab("changes")))();
    await page.waitForFunction(...front("changes"));
    for (const [i, [kind, name]] of KINDS.entries()) {
      const next = KINDS[i + 1]?.[0];
      const shownNext = next ? front(next) : () => document.querySelectorAll(".side-tab").length === 1 && !!document.querySelector(".side-tab.selected[data-side-tab=new]") && !!document.querySelector(".side-body .side-new");
      const what = next ? `the one after it in front` : `a new tab in its place`;
      if (kind === "browser") await show(`${label}: ⌘W, on the ${name} tab in front beside the chat: ${what}`, () => shortcut("W", "meta"), shownNext);
      else await show(`${label}: the ${name} tab's ×: ${what}`, await click(page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-close`)), shownNext);
    }
  };

  /** Chats of 400 messages: shown from others, from the new chat page and from one another, their Chat and Tests tabs (scrolled up too), Legacy and Spec. */
  const heavy = async (label) => {
    await row("Alpha one").click();
    await page.waitForFunction(...shown("Alpha one"));
    await sleep(300);
    for (const [what, act, isShown] of [
      ["a task's row, its chat of 400 messages", place("Heavy one"), shown("Heavy one")],
      ["another chat of 400 messages' tab, in the same task (its agent's)", agentTab("Heavy two"), shown("Heavy two")],
      ["a short chat's row, from a chat of 400 messages", row("Delta one"), shown("Delta one")],
      ["a chat of 400 messages' row, from a short one", row("Heavy one"), shown("Heavy one")],
      ["New chat, from a chat of 400 messages: the project's Kanban", page.locator(".sidebar-top .row-main", { hasText: "New chat" }), kanban],
      ["a chat of 400 messages' row, from the Kanban", row("Heavy one"), shown("Heavy one")],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    await show(`${label}: ⌃Tab, to a chat of 400 messages`, () => shortcut("Tab", "control"), shown("Heavy two"));
    const whole = () => document.querySelectorAll(".messages:not([hidden]) .messages-inner .message").length === 200 && !document.querySelector(".messages:not([hidden]) :is(.tests-view, .spec-view)");
    for (const [what, act, isShown] of [
      ["a chat of 400 messages' Tests tab", tabButton("Tests"), testsShown(3)],
      ["back to its Chat tab", tabButton("Chat"), whole],
      ["its Tests tab again", tabButton("Tests"), testsShown(3)],
      ["its Chat tab again", tabButton("Chat"), whole],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    // Scrolled up: its Tests tab, and back on Chat, where it was.
    await pick(".messages-inner .message", 100, 120);
    const up = await show(`${label}: a chat of 400 messages' Tests tab, scrolled up`, await click(tabButton("Tests")), testsShown(3), { bottom: false });
    const back = await show(`${label}: back to its Chat tab, scrolled up`, await click(tabButton("Chat")), whole, { bottom: false });
    check(back.at(-1).top === up[0].top && back.at(-1).clicked === up[0].clicked, `${label}: back on its Chat tab, the chat of 400 messages is where it was scrolled`, short([up[0], back.at(-1)]));
    await pick(".messages-inner .message", -1, "bottom");
    await show(`${label}: Spec, over a chat of 400 messages`, await click(await mode("Spec")), () => !!document.querySelector(".messages:not([hidden]) .spec-view .spec-item"));
    await show(`${label}: Legacy, over it again`, await click(await mode("Legacy")), whole);
  };

  /** The chats' lines at their bottom, scrolled up and at the top; showing other chats. */
  const pass = async (label, n) => {
    await row("Alpha one").click();
    await page.waitForFunction(...shown("Alpha one"));
    await sleep(600);
    await toggle(`${label}: a group of tool calls, at the chat's bottom`, ".tool-group-head", -1, "bottom");
    await toggle(`${label}: a tool call's results, at the chat's bottom`, "button.tool-call-head", -1, "bottom");
    await toggle(`${label}: a group of tool calls, scrolled up`, ".tool-group-head", -3, 200);
    await toggle(`${label}: the instructions, at the top`, ".instructions-head", 0, "top");
    for (const [what, act, isShown] of [
      ["a chat's tab in the same task (its agent's)", agentTab("Alpha two"), shown("Alpha two")],
      ["a task's row", place("Beta chat"), shown("Beta chat")],
      ["a short chat's tab (its agent's)", agentTab("Beta short"), shown("Beta short")],
      ["a task's row, from another's agent", row("Alpha one"), shown("Alpha one")],
      ["an agent's tab, on a branch", agentTab("Fix agent"), shown("Fix agent")],
      ["a chat's row from a branch", row("Alpha one"), shown("Alpha one")],
      ["the agent's tab again, from its task's chat", agentTab("Fix agent"), shown("Fix agent")],
      // A project's row opens its Kanban; its chats, with no folder, are rows under it.
      ["a chat's row, in a project without a folder", row("Notes chat"), shown("Notes chat")],
      ["a chat in Chats", row("Loose chat"), shown("Loose chat")],
      ["a task's chat from Chats", row("Alpha one"), shown("Alpha one")],
      ["New chat: the project's Kanban", page.locator(".sidebar-top .row-main", { hasText: "New chat" }), kanban],
      ["a chat from the Kanban", row("Beta chat"), shown("Beta chat")],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    await show(`${label}: ⌘N`, () => shortcut("N", "meta"), kanban);
    // A worktree's new chat page: its project's Kanban, then the worktree picked in its box.
    await pickWorktree("alpha");
    await show(`${label}: ⌃Tab from the new chat page`, () => shortcut("Tab", "control"), () => !document.querySelector(".new-chat"));
    // A chat's Tests tab and back, and the new chat page's, each drawn whole in the frame it shows.
    await row("Alpha one").click();
    await page.waitForFunction(...shown("Alpha one"));
    await sleep(300);
    const tests = () => document.querySelectorAll(".tests-view .test-suite").length === 3 && !!document.querySelector(".tests-refresh");
    const chat = () => document.querySelectorAll(".messages-inner .message").length > 0 && !document.querySelector(".tests-view");
    for (const [what, act, isShown] of [
      ["a chat's Tests tab", tabButton("Tests"), tests],
      ["back to its Chat tab", tabButton("Chat"), chat],
      ["its Tests tab again", tabButton("Tests"), tests],
      // Each chat's own, as the user left it: its agent's, by its tab; its own again, by its row.
      ["another chat's tab (its agent's), from the Tests tab", agentTab("Alpha two"), [([row, view]) => window.flicker.shows(row, view) && !document.querySelector(".tests-view"), AGENTS["Alpha two"]]],
      ["the row of the chat left on its Tests tab", row("Alpha one"), () => window.flicker.shows("Alpha one") && document.querySelectorAll(".tests-view .test-suite").length === 3],
      ["its Chat tab", tabButton("Chat"), chat],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    // The chat first shown on its Tests tab, then on Chat: what's opened in it opens where it is, as in any.
    await toggle(`${label}: a group of tool calls, in a chat first shown on its Tests tab`, ".tool-group-head", -1, "bottom");
    await show(`${label}: ⌘N, the Kanban of Alpha's project`, () => shortcut("N", "meta"), kanban);
    await pickWorktree("alpha");
    for (const [what, act, isShown] of [
      ["the new chat page's Tests tab", tabButton("Tests"), () => document.querySelectorAll(".tests-view .test-suite").length === 3],
      ["the new chat page's Spec Manager tab", tabButton("Spec Manager"), () => !!document.querySelector(".new-chat") && !document.querySelector(".tests-view")],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }

    // Legacy and Spec, over a chat, each drawn whole in the frame it shows.
    await row("Spec chat").click();
    await page.waitForFunction(...shown("Spec chat"));
    await inMode("Legacy");
    await sleep(300);
    await show(`${label}: Spec, over a chat`, await click(await mode("Spec")), () => document.querySelectorAll(".messages:not([hidden]) .spec-item").length === 2 && !document.querySelector(".messages:not([hidden]) .message"));
    await show(`${label}: Legacy, over it again`, await click(await mode("Legacy")), () => document.querySelectorAll(".messages:not([hidden]) .message").length === 2 && !document.querySelector(".messages:not([hidden]) .spec-view"));

    // Closing the chat shown (its row's ⋯, ⌘W), its new chat page (⌘W), deleting the chat shown: the chat shown before it, in the
    // frame it goes. A chat's row's ⋯ is one with no folder's (a task's agents have no rows); an agent's chat goes by ⌘W, or by its
    // tab's ×, which deletes it.
    const backTo = (shown, gone) => [([shown, gone]) => window.flicker.shows(shown) && !document.querySelector(`.tree .row[data-title="${gone}"]`), [shown, gone]];
    const pastChat = async (n) => {
      await page.click('.main-header [aria-label="Past chats"]');
      const item = page.locator(`.chat-history .menu-item[data-tab="${id(n)}"]`);
      await item.waitFor();
      return item;
    };
    await open("Notes chat");
    await show(`${label}: a chat's row, after another's`, await click(row("Notes two")), shown("Notes two"));
    await more("Notes two");
    await show(`${label}: its row's ⋯ Close, on the chat shown`, await click(menuItem("Close")), backTo("Notes chat", "Notes two"));
    await show(`${label}: the chat closed, from Past chats`, await click(await pastChat(17)), shown("Notes two"));
    await open("Delta two");
    await show(`${label}: ⌘W, on the chat shown (an agent's)`, () => shortcut("W", "meta"), backTo("Delta one", "Delta two"));
    await (await click(await pastChat(13)))();
    await page.waitForFunction(...shown("Delta two"));
    await open("Delta one");
    await shortcut("N", "meta");
    await page.waitForSelector(".kanban .new-chat");
    await pickWorktree("delta");
    await show(`${label}: ⌘W, on the new chat page`, () => shortcut("W", "meta"), shown("Delta one"));
    await open(`Doomed ${n}`);
    await page.locator(".main-header .main-tab-item", { has: page.locator(`.main-tab[data-view="${AGENTS[`Doomed ${n}`][1]}"]`) }).locator(".main-tab-close").click();
    const sure = page.locator('.alert button:has-text("Delete")');
    await sure.waitFor();
    await show(`${label}: its tab's × (an agent's), Delete, on the chat shown`, await click(sure), backTo("Delta one", `Doomed ${n}`));

    if ((await page.locator(".side").count()) > 0) await sideTabs(label, n === 1);
  };

  /** Each task's column, and each chat's outside one, starts closed: opened (on a new tab), or closed again, in each the passes show. */
  const columns = async (open) => {
    for (const [title, act] of [["Alpha one", row("Alpha one")], ["Beta chat", place("Beta chat")], ["Spec chat", row("Spec chat")], ["Heavy one", place("Heavy one")], ["Delta one", row("Delta one")], ["Notes chat", row("Notes chat")], ["Notes two", row("Notes two")], ["Loose chat", row("Loose chat")]]) {
      await act.click();
      await page.waitForFunction(...shown(title));
      if ((await page.locator(".side").count()) > 0 !== open) await page.click('.panel-toggles button[aria-label="Side panel"]');
      await page.waitForFunction((open) => !!document.querySelector(".side .side-tab") === open, open);
    }
  };

  // ---- 1200 wide, light, the column beside the chat open
  await columns(true);
  await pass("1200, light", 1);
  await heavy("1200, light");

  // ---- Past chats: a closed chat, and a Claude Code chat (which shows once it's read, not empty first)
  await row("Alpha one").click();
  await page.waitForFunction(...shown("Alpha one"));
  for (const [what, item, isShown] of [
    ["a closed chat from Past chats", `.chat-history .menu-item[data-tab="${id(3)}"]`, shown("Alpha old")],
    ["a Claude Code chat from Past chats", '.chat-history .menu-item[data-tab^="claude:"]', () => document.querySelector(".thread")?.dataset.title === "Style the cart" && document.querySelectorAll(".messages-inner .message").length === 6],
  ]) {
    await page.click('.main-header [aria-label="Past chats"]');
    await page.locator(item).waitFor();
    await show(what, await click(page.locator(item)), isShown);
  }
  // Its worktree's tests, and back: the Claude Code chat drawn again, at its bottom.
  for (const [what, act, isShown] of [
    ["a Claude Code chat's Tests tab", tabButton("Tests"), testsShown(3)],
    ["back to the Claude Code chat's Chat tab", tabButton("Chat"), () => document.querySelector(".thread")?.dataset.title === "Style the cart" && document.querySelectorAll(".messages-inner .message").length === 6 && !document.querySelector(".tests-view")],
  ]) {
    await show(what, await click(act), isShown);
  }
  await show("a chat's row from a Claude Code chat", await click(row("Alpha one")), shown("Alpha one"));

  // ---- while a reply streams: what's opened stays where it is, and the chat keeps to its bottom otherwise
  await open("Alpha two");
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

  // ---- spec mode: a spec's row (each chat has its own mode: this one's made a spec), and from it another chat's, a conversation
  await row("Spec chat").click();
  await page.waitForFunction(...shown("Spec chat"));
  await (await mode("Spec")).click();
  await page.waitForFunction(() => document.querySelectorAll(".messages:not([hidden]) .spec .spec-item").length === 2);
  await row("Alpha one").click();
  await page.waitForFunction(...shown("Alpha one"));
  await sleep(300);
  await show("a spec's row", await click(row("Spec chat")), () => document.querySelectorAll(".messages:not([hidden]) .spec .spec-item").length === 2);
  await show("another chat's row, from a spec", await click(row("Alpha one")), shown("Alpha one"));

  // ---- 900 wide, dark, the column beside the chat open; then 1600 wide, light, closed
  await resize(900);
  await theme("dark");
  await sleep(400);
  await pass("900, dark", 2);
  await resize(1600);
  await theme("light");
  await columns(false);
  await sleep(400);
  await pass("1600, light, no side column", 3);
  await heavy("1600, light, no side column");

  // ---- the column beside the chat open again: Refresh, what's made, the worktree shown archived and deleted
  await columns(true);
  await sleep(400);
  const FIND = "Find this worktree's tests, and record them with test_suites (none, if it has none).";
  /** The chat shows, the last message from the user in it `text`, numbered ("[text 3] " before it); from a new chat page, none's left. */
  const going = (text) => [
    (text) => !document.querySelector(".tests-view, .new-chat") && [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent.replace(/^\[text \d+\] /, "") === text,
    text,
  ];
  /** A spec shows, `text` its last item. */
  const itemGoing = (text) => [(text) => !document.querySelector(".tests-view, .new-chat") && [...document.querySelectorAll(".messages:not([hidden]) .spec-item .spec-text")].at(-1)?.textContent === text, text];
  // What changes as a reply streams in.
  const streaming = ["count", "content", "top", "gap", "open"];
  // Refresh, on a chat's Tests tab: its spec shows, with the item going out at its bottom, its reply after.
  await row("Alpha one").click();
  await page.waitForFunction(...shown("Alpha one"));
  await (await click(tabButton("Tests")))();
  await page.waitForFunction(...testsShown(3));
  await sleep(300);
  await arrive("Refresh, on a chat's Tests tab: its spec, the item going out in it", await click(page.locator(".tests-view .tests-refresh")), itemGoing(FIND), streaming);
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 60000 });

  // A new worktree's page, from its project's row, clicked; its chat, sent: its page at once, then the chat with its row, a spec,
  // its message the first item.
  const project = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("demo")') });
  /** The new chat page shows, its pickers settled: on `worktree`, if given; in `project`, if given, whose row's there. */
  const newPage = (worktree, project) => [
    ([worktree, project]) =>
      !!document.querySelector(".new-chat") &&
      !document.querySelector(".select-menu") &&
      (worktree === null || document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === worktree) &&
      (project === null || (document.querySelector('.new-chat button[aria-label="Project"]')?.textContent === project && [...document.querySelectorAll(".tree .row.depth-0 .label")].some((l) => l.textContent === project))),
    [worktree, project],
  ];
  await project.hover();
  await show("a project's row, clicked", await click(project.locator(".row-main")), newPage("New worktree", null));
  await page.fill(".new-chat .composer textarea", "Make the first page");
  await sleep(300);
  await arrive(
    "a new worktree's chat, sent: its page at once, then made, with its row, a spec with the message its first item",
    () => page.press(".new-chat .composer textarea", "Enter"),
    itemGoing("Make the first page"),
    streaming,
    "Make the first page",
  );
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 60000 });
  // A worktree picked for a new chat: one with another agent's chats to go on with, then one without.
  await (await click(page.locator(".sidebar-top .row-main", { hasText: "New chat" })))();
  await page.waitForSelector(".new-chat");
  for (const tree of ["alpha", "beta"]) {
    await page.click('.new-chat button[aria-label="Worktree"]');
    await page.locator(".select-menu [role=option]").first().waitFor();
    await sleep(200);
    await show(`${tree}, picked for the new chat`, await click(page.locator(".select-menu [role=option]", { hasText: new RegExp(`^${tree}$`) })), newPage(tree, null));
  }
  // A new project, named in the sidebar: its row and its page at once, quiet until it's made, then its new chat page.
  const top = page.locator(".sidebar-top .row", { has: page.locator('.label:text-is("New chat")') });
  await top.hover();
  await top.locator('button[aria-label="More"]').click();
  await menuItem("New project").click();
  await menuItem("Local").click();
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  await page.keyboard.type("fresh");
  {
    const { frames, bars } = await record(
      () => page.keyboard.press("Enter"),
      () => document.querySelector('.new-chat button[aria-label="Project"]')?.textContent === "fresh" && [...document.querySelectorAll(".tree .row.depth-0 .label")].some((l) => l.textContent === "fresh"),
    );
    const [first, last] = [JSON.stringify(frames[0]), JSON.stringify(frames.at(-1))];
    // Each frame as before, its row and page there (as it's made), or as after; in that order.
    const kinds = frames.map((f) => (JSON.stringify(f) === first ? "before" : JSON.stringify(f) === last ? "after" : f.pending === "Project fresh" && f.rows.split("|").includes("fresh") ? "made" : "other"));
    const order = kinds.filter((k, i) => k !== kinds[i - 1]).join(" ");
    check(
      ["before made after", "before after"].includes(order) && frames.length > 4,
      "a new project, named: its row and page at once, quiet until it's made, then its new chat page; no frame in between",
      short(frames.filter((_, i) => kinds[i] === "other").concat(frames.at(-1))),
    );
    check(noBar(bars), "a new project, named: no scrollbar shows", bars);
  }
  // A project from its folder: the new chat page's project picker, Choose folder…, the folder picked (the dialog stands in).
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, ADDED);
  await page.click('.new-chat button[aria-label="Project"]');
  await page.locator(".select-menu [role=option]").first().waitFor();
  await sleep(200);
  await show("a project added from its folder", await click(page.locator(".select-menu [role=option]", { hasText: "Choose folder" })), newPage(null, "added"));

  // The worktree shown, archived (from its row's ⋯), and another deleted: a new worktree's page in its project, in the frame its row goes.
  await row("Heavy one").click();
  await page.waitForFunction(...shown("Heavy one"));
  await more("Heavy one");
  await show("the worktree shown, archived: its project's new worktree page", await click(menuItem("Archive")), () => !!document.querySelector(".new-chat") && document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === "New worktree" && !document.querySelector('.tree .row[data-title="Heavy one"]'));
  await row("Delta one").click();
  await page.waitForFunction(...shown("Delta one"));
  await more("Delta one");
  await menuItem("Delete").click();
  await page.locator('.alert button:has-text("Delete")').waitFor();
  await show("the worktree shown, deleted: its project's new worktree page", await click(page.locator('.alert button:has-text("Delete")')), () => !!document.querySelector(".new-chat") && document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === "New worktree" && !document.querySelector('.tree .row[data-title="Delta one"]'));

  closing = true;
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
