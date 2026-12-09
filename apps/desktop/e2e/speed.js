// Switching between things, closing them and making things is fast, as the user feels it: from the
// click or the key to the first frame drawn showing what they asked for (a chat's Chat and Tests tabs
// too; closed, deleted, what was shown before), timed in the page. With heavy data: 150
// chats in 8 projects of 6 worktrees each, chats of 500 messages with code, file links and tool
// calls with long outputs, a Claude Code chat of 400 messages, a 6000-line file and a 6000-line diff.
// Each interaction is timed a few times; its median and its slowest are under limits, with room for
// other tests and builds running alongside: a switch at 100ms and 300ms (100ms is where it stops
// feeling instant); a chat of 500 messages, or the 6000-line diff, drawn again (or laid out again,
// the side panel shown or hidden beside the chat) at 250ms and 500ms (the chat lays out 9000
// elements), and the chat the first time, its text parsed, at 350ms and 600ms; making something at
// 150ms and 400ms; and what waits on git (a new worktree, a new project) has its click answered (its page
// there at once) within a switch's limits, then what's made within 3s and 8s. And resizing, the window or a panel's edge dragged a step a
// frame beside a chat of 500 messages and the 6000-line file or the changes' diffs: each frame at
// 34ms and 200ms.
// Usage: node e2e/speed.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "speed");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end && !fn()) await sleep(100);
}
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

/** What each kind of interaction may take, in ms: at the median, and at the slowest. */
const SWITCH = { median: 100, worst: 300 };
/** A chat of 500 messages shown again (its text parsed already), or the 6000-line diff; and the chat shown for the first time. */
const LONG = { median: 250, worst: 500 };
const LONG_FIRST = { median: 350, worst: 600 };
const MAKE = { median: 150, worst: 400 };
/** A frame while the window or a panel's edge is dragged: smooth at the median (two frames at 60 a second), a hitch at the slowest. */
const FRAME = { median: 34, worst: 200 };
/** What waits on git: a new worktree's chat. */
const GIT = { median: 3000, worst: 8000 };

// ---- the data: 8 projects of 6 worktrees (and a branch), 3 or more chats in each, long chats, a big file and a big diff
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();

let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];
const WORDS = "the a of to and in is it that was for on are with as be at one have this from or had by word but what some we can out other were all there when up use your how said an each which do their time if will way about many then them write would like so these long make thing see two has look more day could go come did number sound no most people over know water than call first who may down side been now find".split(" ");
const sentence = (n = 8 + Math.floor(random() * 10)) => {
  const words = Array.from({ length: n }, () => pick(WORDS));
  return `${words.join(" ").replace(/^./, (c) => c.toUpperCase())}.`;
};
const paragraph = (n) => Array.from({ length: n }, () => sentence()).join(" ");
const code = (n) => Array.from({ length: n }, (_, i) => `  const ${pick(WORDS)}${i} = items.filter((x) => x.${pick(WORDS)} > ${i}).map((x) => x.${pick(WORDS)});`).join("\n");
const lines = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(4)}  ${sentence(12)}`).join("\n");
let calls = 0;
const call = (name, input, output) => ({ type: `tool-${name}`, toolCallId: `c${++calls}`, state: "output-available", input, output });
/** A reply: text naming files, a group of tool calls with long outputs, code, a list, another call, more text. */
const reply = (i, size) => [
  { type: "step-start" },
  { type: "text", text: `${paragraph(2)} It's in \`src/file${i % 40}.ts\` and \`src/app.ts:12\`.` },
  call("bash", { command: `npm test -- part${i}` }, { output: lines(size * 4), exitCode: 0 }),
  call("read_file", { path: `src/file${i % 40}.ts` }, lines(size * 8)),
  call("grep", { pattern: pick(WORDS) }, lines(size)),
  { type: "step-start" },
  { type: "text", text: `Here's part ${i}:\n\n\`\`\`ts\nexport function part${i}(items: Item[]) {\n${code(size * 2 + 4)}\n}\n\`\`\`\n\n- ${sentence()}\n- ${sentence()}\n- ${sentence()}` },
  call("edit_file", { path: `src/file${i % 40}.ts`, old_string: code(2), new_string: code(3) }, "Edited."),
  { type: "text", text: paragraph(1) },
];
const now = Date.now();
let made = 0;
const id = () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
const threads = [];
/** A chat of `exchanges` messages and replies; `size` makes its outputs and code longer. */
const chat = (title, projectId, worktreePath, exchanges, size = 1, extra = {}) => {
  const at = now - 5e6 + threads.length * 1000;
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: `${made + 1}-u${i}`, role: "user", text: `${title}, part ${i}: ${sentence()}`, createdAt: at + i });
    messages.push({ id: `${made + 1}-a${i}`, role: "assistant", text: "", parts: reply(i, size), createdAt: at + i });
  }
  const thread = { id: id(), projectId, worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: now, model: "claude-sonnet-5-5", messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
  threads.push(thread);
  return thread;
};
/** What the chat's last message from the user says, as shown. */
const lastSaid = (thread) => thread.messages.filter((m) => m.role === "user").at(-1)?.text ?? null;

const projects = [];
for (let p = 0; p < 8; p++) {
  const name = `proj${p}`;
  const repo = path.join(WORK, name);
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".github", "workflows"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".github", "workflows", "ci.yml"), "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
  fs.writeFileSync(path.join(repo, "README.md"), `# ${name}\n`);
  fs.writeFileSync(path.join(repo, "AGENTS.md"), "# Agents\n\nRun the tests before you're done.\n");
  for (let f = 0; f < 40; f++) fs.writeFileSync(path.join(repo, "src", `file${f}.ts`), `${code(60)}\n`);
  fs.writeFileSync(path.join(repo, "src", "app.ts"), `${code(200)}\n`);
  if (p === 0) fs.writeFileSync(path.join(repo, "src", "big.ts"), `${Array.from({ length: 6000 }, (_, i) => `export const value${i} = ${i} * 2; // ${sentence(6)}`).join("\n")}\n`);
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  const tasks = [];
  for (let t = 0; t < 6; t++) {
    const tree = path.join(WORK, `${name}-task${t}`);
    git(repo, "worktree", "add", "-qb", `task${t}`, tree);
    tasks.push(tree);
  }
  projects.push({ id: `p${p}`, name, path: repo, tasks });
}
// Repositories to add as projects, from their folders.
const ADDED = [0, 1, 2].map((i) => {
  const repo = path.join(WORK, `added${i}`);
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, "README.md"), `# added${i}\n`);
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  return repo;
});
const P0 = projects[0];
// A branch proj0's task0 started.
const FIX = path.join(WORK, "proj0-task0-fix");
git(P0.path, "worktree", "add", "-qb", "task0-fix", FIX, "task0");
// A big diff in proj0's task1: a commit of its own, then 30 files changed, 200 lines each.
fs.writeFileSync(path.join(P0.tasks[1], "src", "extra.ts"), `${code(50)}\n`);
git(P0.tasks[1], "add", ".");
git(P0.tasks[1], "commit", "-qm", "Add extra");
for (let f = 0; f < 30; f++) fs.writeFileSync(path.join(P0.tasks[1], "src", `file${f}.ts`), `${code(200)}\n`);
// task0's tests, as its agent recorded them, a group among them: its chats' Tests tab, and its new chat page's.
fs.mkdirSync(path.join(P0.tasks[0], ".void"));
fs.writeFileSync(path.join(P0.tasks[0], ".void", ".gitignore"), ".gitignore\ntests.json\ntest-state.json\n");
fs.writeFileSync(
  path.join(P0.tasks[0], ".void", "tests.json"),
  JSON.stringify({ unit: { description: "Unit tests", files: ["src/app.ts"] }, e2e: { description: "End to end", suites: { sidebar: { description: "The sidebar", files: ["src/file1.ts"] }, chat: { description: "The chat", files: ["src/file2.ts"] } } } }),
);
fs.writeFileSync(path.join(P0.tasks[0], ".void", "test-state.json"), JSON.stringify({ unit: { state: "passed" }, "e2e/sidebar": { state: "failed", message: "It broke." } }));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([...projects.map(({ id, name, path }) => ({ id, name, path })), { id: "p-notes", name: "notes" }]));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [FIX]: P0.tasks[0] } }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy", autoApprove: true }));

// proj0's task0: two long chats, two short ones, a closed one; its branch, one; task1: a long one, with the big diff; task5: a
// short one, its first; proj1, a long one; every worktree, 3 chats of 30 exchanges or more. A project without a folder, and a
// chat in no project.
const heavyA = chat("Heavy A", "p0", P0.tasks[0], 250, 2);
const heavyB = chat("Heavy B", "p0", P0.tasks[0], 250, 2);
const lightA = chat("Light A", "p0", P0.tasks[0], 3);
const lightB = chat("Light B", "p0", P0.tasks[0], 3);
// A short chat that's a task's own (task5's first), for its mode: an agent's (task0's other chats) is its task's.
const lightC = chat("Light C", "p0", P0.tasks[5], 3);
const closed = chat("Closed one", "p0", P0.tasks[0], 30, 1, { archivedAt: now - 1000 });
const fixAgent = chat("Fix agent", "p0", FIX, 30);
const heavyC = chat("Heavy C", "p0", P0.tasks[1], 250, 2);
const heavyD = chat("Heavy D", "p1", projects[1].tasks[0], 250, 2);
for (const project of projects) {
  for (const [t, tree] of project.tasks.entries()) {
    const have = threads.filter((th) => th.worktreePath === tree && !th.archivedAt).length;
    for (let c = have; c < 3; c++) chat(`${project.name} t${t} c${c}`, project.id, tree, 30);
  }
}
// Chats to delete, in proj0's task2, after its own.
const doomed = [0, 1, 2].map((i) => chat(`Doomed ${i}`, "p0", P0.tasks[2], 3));
const notes = chat("Notes one", "p-notes", null, 30);
// Another there: a chat's row's ⋯ Close goes back to the one shown before it in its place.
const notesTwo = chat("Notes two", "p-notes", null, 3);
const loose = chat("Loose one", null, null, 30);
const named = (title) => threads.find((t) => t.title === title);
// A task's agents (its other chats, and its branch's) have no rows: each is a tab over its chat, oldest first, its task's row
// standing for them all. task0's: Heavy B, Light A, Light B, then Closed one while it's open, then its branch's, Fix agent; task2's,
// after its own two others, the chats to delete, each the third once those before it have gone.
const AGENTS = new Map([
  [heavyB, ["Heavy A", "Agent 1"]],
  [lightA, ["Heavy A", "Agent 2"]],
  [lightB, ["Heavy A", "Agent 3"]],
  [closed, ["Heavy A", "Agent 4"]],
  [fixAgent, ["Heavy A", "Agent 4"]],
  ...doomed.map((t) => [t, ["proj0 t2 c0", "Agent 3"]]),
]);
/** Where the chat shows: its row (its task's, for an agent) selected, and its tab over the chat (Spec Manager, its own; an agent's). */
const where = (thread) => AGENTS.get(thread) ?? [thread.title, "Spec Manager"];
const total = fs.readdirSync(path.join(DATA, "threads")).reduce((sum, f) => sum + fs.statSync(path.join(DATA, "threads", f)).size, 0);
// A Claude Code chat in task0, of 400 messages. Claude Code cuts a long folder's name at 200 characters and adds a hash.
{
  const cwd = P0.tasks[0];
  const key = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const dir = path.join(HOME, ".claude", "projects", key.length > 200 ? `${key.slice(0, 200)}-1a2b3c` : key);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date(now - 60_000).toISOString();
  const entries = [{ type: "ai-title", aiTitle: "Style the cart" }];
  for (let i = 0; i < 200; i++) {
    entries.push({ type: "user", uuid: `cu${i}`, timestamp: stamp, cwd, message: { role: "user", content: `style the cart, part ${i}` } });
    entries.push({ type: "assistant", uuid: `ca${i}`, timestamp: stamp, cwd, message: { role: "assistant", content: [{ type: "text", text: `${paragraph(3)}\n\n\`\`\`css\n.cart { color: red; }\n\`\`\`` }] } });
  }
  fs.writeFileSync(path.join(dir, "11111111-2222-4333-8444-555555555555.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
console.log(`${threads.length} chats, ${(total / 1e6).toFixed(1)} MB of them`);

/**
 * In the page: times an interaction, from its input (the gesture's first event, a press or a key;
 * or the time given, for a shortcut the main process takes) to the first frame drawn once each of
 * `dones` holds (checked as the page changes, and at each frame): that frame made, the task after it.
 */
function installTimer() {
  let watch = null;
  const now = () => performance.timeOrigin + performance.now();
  const noted = (event) => {
    if (watch && watch.start === null && !watch.given) watch.start = performance.timeOrigin + event.timeStamp;
  };
  for (const type of ["pointerdown", "mousedown", "keydown"]) addEventListener(type, noted, true);
  const look = () => {
    if (watch) watch.dones.forEach((done, i) => !watch.seen[i] && done() && (watch.seen[i] = true));
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.timer = {
    watch(dones, given) {
      if (dones.some((done) => done())) throw new Error("It shows already.");
      const w = (watch = { dones, given, start: null, seen: dones.map(() => false), ends: dones.map(() => null) });
      const frame = () => {
        if (watch !== w) return;
        look();
        for (const [i, seen] of w.seen.entries()) {
          if (!seen || w.ends[i] !== null) continue;
          w.ends[i] = 0;
          const channel = new MessageChannel();
          channel.port1.onmessage = () => (w.ends[i] = now());
          channel.port2.postMessage(null);
        }
        if (w.ends.some((end) => end === null)) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    from(start) {
      watch.start = start;
    },
    result: () => (watch && watch.start !== null && watch.ends.every((end) => end) ? watch.ends.map((end) => end - watch.start) : null),
  };
}

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA }).filter(([name]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(name)),
    ),
    timeout: 60000,
  });
  // What goes wrong in the main process, and the window's page crashing, as they happen.
  app.process().stderr.on("data", (d) => /error|crash|fatal/i.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  let closing = false;
  page.on("crash", () => console.log("  [the window's page crashed]"));
  app.process().on("exit", (code, signal) => closing || console.log(`  [the app's main process exited: ${code ?? signal}]`));
  page.on("close", () => closing || console.log("  [the window's page closed]"));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  // Playwright makes the page light; the app's theme decides instead.
  await page.emulateMedia({ colorScheme: null });
  await page.waitForSelector(".sidebar .row", { timeout: 60000 });
  await page.evaluate(installTimer);
  const cdp = await page.context().newCDPSession(page);

  /** The mouse over the middle of `locator` a moment (so hovering changes nothing more); then, to time, a press there, down and up at once. */
  const clickOn = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await sleep(150);
    return () => {
      void cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      return cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }).then(() => null);
    };
  };
  const click = async (locator) => (await clickOn(locator))();
  /** A key in the page. */
  const key = (name) => () => page.keyboard.press(name).then(() => null);
  /** A shortcut as the keyboard sends it: the app's shortcuts are the main process's, so it says when it sent it. */
  const shortcut = (keyCode, ...modifiers) => {
    const act = () =>
      app.evaluate(
        ({ BrowserWindow }, [keyCode, modifiers]) => {
          const wc = BrowserWindow.getAllWindows()[0].webContents;
          const at = performance.timeOrigin + performance.now();
          wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
          wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
          return at;
        },
        [keyCode, modifiers],
      );
    act.given = true;
    return act;
  };
  /** How long `act` takes to show what `done` says (run in the page, given `arg`), in ms; for several, how long each takes. */
  const timed = async (act, done, arg = null) => {
    const dones = Array.isArray(done) ? done : [done];
    await page.evaluate(`timer.watch([${dones.map((d) => `() => (${d})(${JSON.stringify(arg)})`).join(", ")}], ${act.given ? "true" : "false"})`);
    const at = await act();
    if (typeof at === "number") await page.evaluate((t) => timer.from(t), at);
    const result = await page.waitForFunction(() => timer.result(), null, { timeout: 60000, polling: 50 });
    const times = (await result.jsonValue()).map(Math.round);
    return Array.isArray(done) ? times : times[0];
  };
  /** Until the page has been idle a moment: what an interaction set going (a read, a file's links) is done. */
  const idle = () => page.evaluate(() => new Promise((r) => setTimeout(() => requestIdleCallback(r, { timeout: 3000 }), 250)));
  /** Each of `steps` ([its act, made ready to time; what shows then; its arg]) timed in turn, `n` times. */
  const rounds = async (n, steps) => {
    const times = steps.map(() => []);
    for (let r = 0; r < n; r++) {
      for (const [i, [act, done, arg]] of steps.entries()) {
        times[i].push(await timed(await act(), done, arg));
        await idle();
      }
    }
    return times;
  };
  const results = [];
  /** The interaction's times against its limits. */
  const within = (what, times, limit) => {
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const worst = sorted.at(-1);
    results.push({ what, median, worst });
    check(median <= limit.median && worst <= limit.worst, `${what}: median ${median}ms (at most ${limit.median}), slowest ${worst}ms (at most ${limit.worst})`, times);
  };

  const row = (title) => page.locator(`.tree .row[data-title="${title}"] .row-main`);
  const place = (label) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${label}")`) });
  /** A chat is shown, its row `row` selected (its task's, for an agent) and its tab `tab` over it, at its bottom, its last message from the user `last`. */
  const chatShown = ([row, tab, last]) => {
    const messages = document.querySelector(".messages:not([hidden])");
    return (
      !document.querySelector(".new-chat") &&
      document.querySelector(".tree .row.selected")?.dataset.title === row &&
      document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === tab &&
      [...document.querySelectorAll(".messages-inner .message")].at(-1)?.textContent === last &&
      messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
    );
  };
  /** The same, drawn whole: each of its `count` messages from the user there. */
  const chatWhole = ([title, last, count]) => {
    const messages = document.querySelector(".messages:not([hidden])");
    return (
      !document.querySelector(".new-chat") &&
      !document.querySelector(".messages:not([hidden]) :is(.spec-view, .tests-view)") &&
      document.querySelector(".tree .row.selected")?.dataset.title === title &&
      document.querySelectorAll(".messages:not([hidden]) .messages-inner .message").length === count &&
      [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === last &&
      messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
    );
  };
  const whole = (thread) => [thread.title, lastSaid(thread), thread.messages.filter((m) => m.role === "user").length];
  /** What shows the chat: its row; an agent's, its tab over its task's chat (shown). */
  const opener = (thread) => (AGENTS.has(thread) ? page.locator(".main-header .main-tab", { hasText: where(thread)[1] }) : row(thread.title));
  const opening = (thread, target = opener(thread)) => [() => clickOn(target), chatShown, [...where(thread), lastSaid(thread)]];
  /** The chat, shown from its row (or `target`), an agent's from its tab, its task's page first if it isn't shown: how long it took. */
  const show = async (thread, target) => {
    const agent = !target && AGENTS.get(thread);
    const onTask = ([task, tab]) => document.querySelector(".page-title .bar-title")?.textContent === task && [...document.querySelectorAll(".main-header .main-tab .label")].some((l) => l.textContent === tab);
    if (agent && !(await page.evaluate(onTask, agent))) {
      await click(row(agent[0]));
      await page.waitForFunction(onTask, agent);
      await idle();
    }
    const [act, done, arg] = opening(thread, target);
    const time = await timed(await act(), done, arg);
    await idle();
    return time;
  };
  const newChatShown = () => !!document.querySelector(".new-chat .composer textarea");
  /** The project's Kanban, its new chat page (New chat's, ⌘N's), its input box at its bottom. */
  const kanbanShown = () => !!document.querySelector(".kanban .new-chat .composer textarea");
  /** A worktree's new chat page, from the Kanban: picked in its box's Worktree picker. */
  const pickWorktree = async (label) => {
    await click(page.locator('.kanban .new-chat button[aria-label="Worktree"]'));
    await click(page.locator(".select-menu [role=option]", { hasText: new RegExp(`^${label}$`) }));
    await page.waitForFunction((label) => document.querySelector('.new-chat:not(.docked) button[aria-label="Worktree"]')?.textContent === label && !document.querySelector(".select-menu"), label);
    await idle();
  };
  const quiet = () => page.waitForFunction(() => !document.querySelector('.composer button[aria-label="Stop"]'), null, { timeout: 30000 });

  await show(lightA);

  // ---- the sidebar's rows, and a task's agents' tabs: a chat in the same task, short or long, another worktree's, another
  // project's, a branch's…
  {
    const [a, b] = await rounds(5, [opening(lightB), opening(lightA)]);
    within("a short chat's tab (an agent's), in the same task", [...a, ...b], SWITCH);
    const first = [];
    for (const t of [heavyA, heavyB, heavyC, heavyD]) first.push(await show(t));
    within("a chat of 500 messages, shown the first time", first, LONG_FIRST);
    const [c, d] = await rounds(4, [opening(heavyA), opening(heavyB)]);
    within("a chat of 500 messages, in the same task: its row, or its agent's tab", [...c, ...d], LONG);
    const [e, f] = await rounds(4, [opening(named("proj0 t2 c0")), opening(named("proj0 t3 c0"))]);
    within("another worktree's row, its chat of 60 messages", [...e, ...f], SWITCH);
    const [g, h] = await rounds(4, [opening(named("proj3 t0 c0")), opening(named("proj5 t1 c0"))]);
    within("another project's worktree's row", [...g, ...h], SWITCH);
    // An agent's tab, on its branch, from another of its task's.
    await show(lightA);
    const [i] = await rounds(4, [opening(fixAgent), opening(lightA)]);
    within("an agent's tab, on a branch", i, SWITCH);
    // A project's row opens its Kanban; its chats, with no folder, are rows under it. Back each time by a task's row.
    const [j] = await rounds(4, [opening(notes), opening(lightC)]);
    within("a chat's row, in a project without a folder", j, SWITCH);
    const [k] = await rounds(4, [opening(loose, place("No Project")), opening(lightC)]);
    within("Chats, in no project", k, SWITCH);
    const caret = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("proj2")') }).locator(".row-caret");
    const [l, m] = await rounds(4, [
      [() => clickOn(caret), () => document.querySelector('.tree .row.depth-0 .row-caret[aria-expanded="false"]') !== null],
      [() => clickOn(caret), () => document.querySelector('.tree .row.depth-0 .row-caret[aria-expanded="false"]') === null],
    ]);
    within("a project's chats, hidden", l, SWITCH);
    within("a project's chats, shown again", m, SWITCH);
  }

  // ---- New chat (the project's Kanban) and back, ⌘N, ⌃Tab through a worktree's tabs
  {
    const [a, b] = await rounds(4, [[() => clickOn(page.locator(".sidebar-top .row-main", { hasText: "New chat" })), kanbanShown], opening(lightC)]);
    within("New chat, its project's Kanban", a, SWITCH);
    within("a chat's row, from the Kanban", b, SWITCH);
    const [c] = await rounds(4, [[() => shortcut("N", "meta"), kanbanShown], opening(lightC)]);
    within("⌘N", c, SWITCH);
    // task0's tabs, in order: Heavy A, Heavy B, Light A, Light B, then its new chat's (task0 picked on the Kanban).
    const tab = (thread) => [() => shortcut("Tab", "control"), chatShown, [...where(thread), lastSaid(thread)]];
    await click(page.locator(".sidebar-top .row-main", { hasText: "New chat" }));
    await page.waitForFunction(kanbanShown);
    await pickWorktree("task0");
    await show(lightB);
    const times = await rounds(3, [[() => shortcut("Tab", "control"), newChatShown], tab(heavyA), tab(heavyB), tab(lightA), tab(lightB)]);
    within("⌃Tab, to the new chat page", times[0], SWITCH);
    within("⌃Tab, to a chat of 500 messages", [...times[1], ...times[2]], LONG);
    within("⌃Tab, to a short chat", [...times[3], ...times[4]], SWITCH);
  }

  // ---- Past chats: its menu, a closed chat (and ⌘W closing it again, back to the chat shown before), a Claude Code chat
  {
    await show(lightA);
    const menu = () => clickOn(page.locator('.main-header [aria-label="Past chats"]'));
    const listed = () => !!document.querySelector(".chat-history .menu-item");
    const [a] = await rounds(3, [[menu, listed], [() => key("Escape"), () => !document.querySelector(".chat-history")]]);
    within("Past chats", a, SWITCH);
    const reopened = [];
    const closing = [];
    const agent = [];
    for (let i = 0; i < 3; i++) {
      await (await menu())();
      await page.locator(".chat-history .menu-item").first().waitFor();
      reopened.push(await timed(await clickOn(page.locator(`.chat-history .menu-item[data-tab="${closed.id}"]`)), chatShown, [...where(closed), lastSaid(closed)]));
      await idle();
      closing.push(await timed(shortcut("W", "meta"), chatShown, [...where(lightA), lastSaid(lightA)]));
      await idle();
      await (await menu())();
      await page.locator(".chat-history .menu-item").first().waitFor();
      const claude = '.chat-history .menu-item[data-tab^="claude:"]';
      agent.push(await timed(await clickOn(page.locator(claude)), () => document.querySelector(".thread")?.dataset.title === "Style the cart" && document.querySelectorAll(".messages-inner .message").length === 200));
      await idle();
      await show(lightA);
    }
    within("a closed chat, from Past chats", reopened, SWITCH);
    within("⌘W, closing the chat shown", closing, SWITCH);
    within("a Claude Code chat of 400 messages, from Past chats", agent, SWITCH);
  }

  // ---- closing the chat shown (its row's ⋯ Close), deleting it (an agent's, its tab's ×), closing the new chat page (⌘W): the one
  // shown before it shows
  {
    /** As `chatShown`, the chat `gone`'s row no longer there. */
    const shownFor = ([row, tab, last, gone]) => {
      const messages = document.querySelector(".messages:not([hidden])");
      return (
        !document.querySelector(".new-chat") &&
        !document.querySelector(`.tree .row[data-title="${gone}"]`) &&
        document.querySelector(".tree .row.selected")?.dataset.title === row &&
        document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === tab &&
        [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === last &&
        messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
      );
    };
    /** The ⋯ menu of the chat `title`'s row, open. */
    const more = async (title) => {
      const chatRow = page.locator(`.tree .row[data-title="${title}"]`);
      await chatRow.scrollIntoViewIfNeeded();
      await chatRow.hover();
      await click(chatRow.locator('button[aria-label="More"]'));
      await page.locator("[role=menu] [role=menuitem]").first().waitFor();
    };
    const item = (name) => page.locator("[role=menu] [role=menuitem]", { hasText: name });
    // Notes one shown, then Notes two, closed: Notes one again. Notes two then opened again, from Past chats. Chats in a project
    // without a folder, whose rows have the menu: a task's agents have no rows.
    const closed = [];
    await show(notes);
    for (let i = 0; i < 3; i++) {
      await show(notesTwo);
      await more(notesTwo.title);
      closed.push(await timed(await clickOn(item("Close")), shownFor, [...where(notes), lastSaid(notes), notesTwo.title]));
      await idle();
      await click(page.locator('.main-header [aria-label="Past chats"]'));
      await click(page.locator(`.chat-history .menu-item[data-tab="${notesTwo.id}"]`));
      await page.waitForFunction(chatShown, [...where(notesTwo), lastSaid(notesTwo)]);
      await idle();
      await show(notes);
    }
    within("a chat's ⋯ Close, on the chat shown: the one shown before it", closed, SWITCH);
    const base = named("proj0 t2 c0");
    await show(base);
    const deleted = [];
    for (const gone of doomed) {
      await show(gone);
      // An agent's: its tab's ×, which deletes it, once asked.
      await click(page.locator(`.main-header button[aria-label="Close ${where(gone)[1]}"]`));
      const sure = page.locator('.alert button:has-text("Delete")');
      await sure.waitFor();
      deleted.push(await timed(await clickOn(sure), shownFor, [...where(base), lastSaid(base), gone.title]));
      await idle();
    }
    within("an agent's tab's ×, deleting the chat shown: the one shown before it", deleted, SWITCH);
    await show(lightA);
    const back = [];
    for (let i = 0; i < 3; i++) {
      // ⌘N, the Kanban; Light A's worktree picked there, its new chat page.
      await timed(shortcut("N", "meta"), kanbanShown);
      await idle();
      await pickWorktree("task0");
      back.push(await timed(shortcut("W", "meta"), chatShown, [...where(lightA), lastSaid(lightA)]));
      await idle();
    }
    within("⌘W, on the new chat page: the chat shown before it", back, SWITCH);
  }

  // ---- in a chat: Spec and Legacy (the chat drawn whole again, at its bottom), a group of tool calls
  {
    // The chat mode, from its tab's right-click menu (Spec Manager's, showing it as a spec or a conversation): Chat mode
    // (Legacy), or Spec mode, timed from its click.
    const mode = (name) => async () => {
      await page.locator(".main-header .main-tab").first().click({ button: "right" });
      return clickOn(page.locator(".menu .menu-item", { hasText: name === "Legacy" ? "Chat mode" : "Spec mode" }));
    };
    const spec = () => !!document.querySelector(".messages:not([hidden]) .spec-view .spec-item");
    await show(lightC);
    let [a, b] = await rounds(3, [[mode("Spec"), spec], [mode("Legacy"), chatWhole, whole(lightC)]]);
    within("Spec, in a short chat", a, SWITCH);
    within("Legacy, in a short chat", b, SWITCH);
    // The first switch gives the other chats the app's mode, a while for this many: Legacy, picked meanwhile, isn't saved over.
    const modes = () => ({ chat: JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${lightC.id}.json`), "utf8")).mode, app: JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8")).mode });
    await until(() => same(modes(), { chat: "legacy", app: "spec" }), 10000);
    check(same(modes(), { chat: "legacy", app: "spec" }), "Spec, then Legacy at once: the chat's saved as Legacy; new chats start as specs, as Spec made them", modes());
    await show(heavyA);
    [a, b] = await rounds(3, [[mode("Spec"), spec], [mode("Legacy"), chatWhole, whole(heavyA)]]);
    within("Spec, in a chat of 500 messages", a, SWITCH);
    within("Legacy, in a chat of 500 messages", b, LONG);
    const head = page.locator(".messages-inner .tool-group-head").last();
    const state = (s) => [...document.querySelectorAll(".messages-inner .tool-group")].at(-1)?.dataset.state === s;
    const [c, d] = await rounds(4, [[() => clickOn(head), state, "open"], [() => clickOn(head), state, "closed"]]);
    within("a group of tool calls, opened", c, SWITCH);
    within("a group of tool calls, closed", d, SWITCH);
  }

  // ---- the Chat and Tests tabs: in a chat of 500 messages (back on Chat, the chat whole at its bottom); and on the new chat page (its
  // worktree picked on the Kanban), Spec Manager and Tests
  {
    // A header tab by its name; Chat, the chat's tab (Spec Manager) showing it as a conversation.
    const tab = (name) => () => clickOn(name === "Chat" ? page.locator('.main-header .main-tab[data-view="chat"]') : page.locator(".main-header .main-tab", { hasText: name }));
    // The chat's kept under its tests, hidden.
    const tests = () => document.querySelectorAll(".tests-view .test-suite").length === 4 && !!document.querySelector(".tests-view .tests-refresh") && !document.querySelector(".messages:not([hidden]) .messages-inner .message");
    // Heavy A, shown still.
    const [a, b] = await rounds(4, [[tab("Tests"), tests], [tab("Chat"), chatWhole, whole(heavyA)]]);
    within("the Tests tab, in a chat of 500 messages", a, SWITCH);
    within("the Chat tab, from the Tests tab, its 500 messages whole at its bottom", b, SWITCH);
    await timed(shortcut("N", "meta"), kanbanShown);
    await idle();
    await pickWorktree("task0");
    const newTests = () => document.querySelectorAll(".tests-view .test-suite").length === 4 && !!document.querySelector(".new-chat-kept[hidden]");
    const newChat = () => !document.querySelector(".tests-view") && !!document.querySelector(".new-chat-kept:not([hidden]) .new-chat .composer textarea");
    const [c, d] = await rounds(4, [[tab("Tests"), newTests], [tab("Spec Manager"), newChat]]);
    within("the new chat page's Tests tab", c, SWITCH);
    within("the new chat page's Spec Manager tab, from its Tests tab", d, SWITCH);
  }

  // ---- the column beside the chat: a new tab, each kind of tab, switching between them. The task's column starts closed: its
  // button opens it, on a new tab.
  await show(heavyC);
  await click(page.locator('.panel-toggles button[aria-label="Side panel"]'));
  await page.waitForFunction(() => !!document.querySelector(".side-body .side-new"));
  await idle();
  const sideTab = (kind) => page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-main`);
  /** The tab of `kind` is in front, its view there (the changes' as soon as it is: its diff may wait on git). */
  const sideShown = (kind) => {
    const views = { changes: ".review", files: ".files", terminal: ".terminal-view .xterm", ci: ".ci, .ci-empty", pr: ".pr-choose", browser: ".browser-view" };
    return document.querySelector(".side-tab.selected")?.dataset.sideTab === kind && views[kind].split(", ").some((view) => document.querySelector(`.side-body ${view}`));
  };
  /** The same, with the changes' diff drawn, once it's been read. */
  const sideDrawn = (kind) => {
    const views = { changes: ".review .changed-file .diff", files: ".files", terminal: ".terminal-view .xterm", ci: ".ci, .ci-empty", pr: ".pr-choose", browser: ".browser-view" };
    return document.querySelector(".side-tab.selected")?.dataset.sideTab === kind && views[kind].split(", ").some((view) => document.querySelector(`.side-body ${view}`));
  };
  const KINDS = [["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["ci", "CI"], ["pr", "PR"], ["browser", "Browser"]];
  {
    const plus = [];
    const chosen = [];
    for (const [i, [kind, label]] of KINDS.entries()) {
      // The first in the chat's lone new tab; the others each in one added after it.
      if (i > 0) plus.push(await timed(await clickOn(page.locator('.side-tabs button[aria-label="New tab"]')), (n) => document.querySelectorAll(".side-tab").length === n, i + 1));
      await idle();
      chosen.push(await timed(await clickOn(page.locator(`.side-new-option:has-text("${label}")`)), sideShown, kind));
      await idle();
    }
    within("a new tab beside the chat (+)", plus, MAKE);
    within("a new tab's kind, chosen (Changes, Files, a terminal, CI, a pull request, a browser)", chosen, MAKE);
    const times = await rounds(3, KINDS.map(([kind]) => [() => clickOn(sideTab(kind)), sideDrawn, kind]));
    KINDS.forEach(([kind, label], i) => within(kind === "changes" ? "the Changes tab, its 6000 lines' diff (as far as it's in view) drawn" : `the ${label} tab`, times[i], kind === "changes" ? LONG : SWITCH));
  }
  // ---- the changes: a diff of 6000 lines shown again, a file in its list, its scopes
  {
    const diffShown = () => document.querySelector(".side-tab.selected")?.dataset.sideTab === "changes" && document.querySelectorAll(".side-body .changed-file").length === 31 && !!document.querySelector(".side-body .changed-file .diff");
    await click(sideTab("changes"));
    await page.waitForFunction(diffShown);
    await idle();
    /** The file named so is at the top of the changes, its lines drawn. */
    const atTop = (name) => {
      const changes = document.querySelector(".side-body .changes");
      const file = [...changes.querySelectorAll(".changed-file")].find((f) => f.querySelector(".changed-file-name")?.textContent === name);
      return !!file?.querySelector(".diff") && Math.abs(file.getBoundingClientRect().top - changes.getBoundingClientRect().top) <= 1;
    };
    const file = (name) => [() => clickOn(page.locator(".review-file", { has: page.locator(".changed-file-name", { hasText: new RegExp(`^${name.replace(".", "\\.")}$`) }) })), atTop, name];
    const [b, c] = await rounds(3, [file("file25.ts"), file("file7.ts")]);
    within("a file in the Changes tab's list", [...b, ...c], SWITCH);
    const scope = (label) => [() => clickOn(page.locator(".review-scope", { hasText: label })), (l) => [...document.querySelectorAll(".review-scope")].find((s) => s.textContent === l)?.getAttribute("aria-pressed") === "true", label];
    const [d, e] = await rounds(3, [scope("Uncommitted changes"), scope("All changes")]);
    // Its 6000 lines' diff, drawn again (as far as it's in view) each time.
    within("the Changes tab's scope, picked", [...d, ...e], LONG);
  }
  // ---- files: opened from the tree, their tabs, one a reply links
  {
    await click(sideTab("files"));
    await page.locator(".file-tree .file-node").first().waitFor();
    const node = (name) => page.locator(`.file-node[data-path="${name}"]`);
    await click(node("src"));
    await node("src/app.ts").waitFor();
    const fileShown = (name) => document.querySelector(".side-tab.selected")?.dataset.sideTab === "files" && document.querySelector(".file-tab.selected .label")?.textContent === name && !!document.querySelector(".file-editor .cm-content .cm-line");
    const opened = [];
    for (const name of ["app.ts", "file1.ts", "file2.ts", "big.ts"]) {
      opened.push(await timed(await clickOn(node(`src/${name}`)), fileShown, name));
      await idle();
    }
    within("a file opened from the tree (one of 6000 lines last)", opened, SWITCH);
    const tabOf = (name) => page.locator(".file-tab", { has: page.locator(`.label:text-is("${name}")`) }).locator(".file-tab-main");
    const [a, b] = await rounds(3, [[() => clickOn(tabOf("app.ts")), fileShown, "app.ts"], [() => clickOn(tabOf("big.ts")), fileShown, "big.ts"]]);
    within("an open file's tab", [...a, ...b], SWITCH);
    // The last reply's links: to its file, and to app.ts.
    const link = (name) => page.locator(".messages-inner .reply").last().locator(".file-link", { hasText: name }).first();
    const [c, d] = await rounds(3, [[() => clickOn(link("file9.ts")), fileShown, "file9.ts"], [() => clickOn(link("app.ts")), fileShown, "app.ts"]]);
    within("a file a reply links, opened beside the chat", [...c, ...d], SWITCH);
    // A file's tab closed (its ×) while it's in front: the one after it (or before) in front. The last opened again from the tree first; then app.ts in front, as it was.
    const closedFiles = [];
    for (const name of ["file1.ts", "file2.ts", "file1.ts"]) {
      await click((await tabOf(name).count()) ? tabOf(name) : node(`src/${name}`));
      await page.waitForFunction(fileShown, name);
      const tabs = await page.locator(".file-tab .label").allInnerTexts();
      const i = tabs.indexOf(name);
      closedFiles.push(await timed(await clickOn(page.locator(`.file-tab button[aria-label="Close ${name}"]`)), fileShown, tabs[i + 1] ?? tabs[i - 1]));
      await idle();
    }
    within("an open file's tab, closed (its ×): the one next to it in front", closedFiles, SWITCH);
    await click(tabOf("app.ts"));
    await page.waitForFunction(fileShown, "app.ts");
  }
  // ---- a tab beside the chat closed (its ×) while it's in front: the one before it in front; then Files in front, as it was
  {
    const closedTabs = [];
    for (const [kind, before] of [["browser", "pr"], ["pr", "ci"], ["ci", "terminal"]]) {
      await click(sideTab(kind));
      await page.waitForFunction(sideShown, kind);
      await idle();
      closedTabs.push(await timed(await clickOn(page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-close`)), sideDrawn, before));
      await idle();
    }
    within("a tab beside the chat, closed (its ×): the one next to it in front", closedTabs, SWITCH);
    await click(sideTab("files"));
    await page.waitForFunction(sideShown, "files");
  }
  // ---- the column hidden and shown, beside the chat of 500 messages, which lays out again at its new width; ⌘J
  {
    const button = () => clickOn(page.locator('.panel-toggles button[aria-label="Side panel"]'));
    const hidden = () => !document.querySelector(".side");
    const shown = () => !!document.querySelector(".side .side-tab");
    const [a, b] = await rounds(3, [[button, hidden], [button, shown]]);
    within("the side panel's button, hiding it beside a chat of 500 messages", a, LONG);
    within("the side panel's button, showing it again", b, LONG);
    const [c, d] = await rounds(3, [[() => shortcut("B", "meta", "alt"), hidden], [() => shortcut("B", "meta", "alt"), shown]]);
    within("⌥⌘B, hiding the side panel beside a chat of 500 messages", c, LONG);
    within("⌥⌘B, showing it again", d, LONG);
    const [e] = await rounds(3, [[() => shortcut("J", "meta"), sideShown, "terminal"], [() => clickOn(sideTab("files")), sideShown, "files"]]);
    within("⌘J, the terminal", e, SWITCH);
  }
  // ---- another chat, with the column open on a file beside it
  {
    const [a, b] = await rounds(3, [opening(lightC), opening(heavyC)]);
    within("a short chat's row, from one with a file open beside it", a, SWITCH);
    within("a chat of 500 messages' row, with a file of 6000 lines open beside it", b, LONG);
  }

  // ---- resizing, beside the chat of 500 messages: the window made narrower and wider, the sidebar's edge and the side
  // panel's dragged out and back, a step a frame; with the file of 6000 lines beside it, then the changes' diffs. Each frame.
  {
    /** In the page: the time between frames, from `start` until `stop`. */
    const start = () =>
      page.evaluate(() => {
        window.drawn = { times: [], on: true };
        const tick = (t) => {
          if (!window.drawn.on) return;
          window.drawn.times.push(t);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    const stop = () =>
      page.evaluate(() => {
        window.drawn.on = false;
        const t = window.drawn.times;
        return t.slice(1).map((time, i) => Math.round(time - t[i]));
      });
    const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
    const widths = [...Array.from({ length: 20 }, (_, i) => 1380 - i * 20), ...Array.from({ length: 20 }, (_, i) => 1020 + i * 20)];
    const sized = async () => {
      for (const width of widths) {
        await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), width);
        await frame();
      }
    };
    const dragged = (handle, dx) => async () => {
      const box = await page.locator(handle).first().boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (const i of [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 20 }, (_, i) => 19 - i)]) {
        await page.mouse.move(x + (dx * i) / 20, y);
        await frame();
      }
      await page.mouse.up();
    };
    const resizes = [
      ["the window made narrower and wider", sized],
      ["the sidebar's edge dragged", dragged(".split-handle", 150)],
      ["the side panel's edge dragged", dragged(".main-split > .split-handle", -200)],
    ];
    for (const [beside, kind] of [["the file of 6000 lines", "files"], ["the changes' diffs", "changes"]]) {
      await click(sideTab(kind));
      await page.waitForFunction(sideDrawn, kind);
      await idle();
      for (const [what, act] of resizes) {
        await start();
        await act();
        const gaps = await stop();
        await idle();
        within(`resizing beside a chat of 500 messages and ${beside}: ${what}, each frame`, gaps, FRAME);
      }
    }
  }

  // ---- Settings: opened, its sections, closed
  {
    const settingsShown = () => !!document.querySelector(".page.settings .settings-nav-item");
    const closedNow = () => !document.querySelector(".page.settings");
    const [a, b] = await rounds(4, [[() => clickOn(page.locator(".sidebar-bottom .row-main")), settingsShown], [() => key("Escape"), closedNow]]);
    within("Settings, opened", a, SWITCH);
    within("Settings, closed", b, SWITCH);
    await click(page.locator(".sidebar-bottom .row-main"));
    await page.waitForFunction(settingsShown);
    const section = (label) => [() => clickOn(page.locator(".settings-nav-item", { hasText: label }).first()), (l) => document.querySelector('.settings-nav-item[data-state="active"]')?.textContent === l, label];
    const times = await rounds(3, [section("Configurations"), section("Skills"), section("Closed chats"), section("Providers"), section("proj3")]);
    within("a section of Settings", times.flat(), SWITCH);
    await page.keyboard.press("Escape");
    await page.waitForFunction(closedNow);
  }

  // ---- the new chat page's worktree picker (the Kanban's, at first)
  {
    await show(lightA);
    await click(page.locator(".sidebar-top .row-main", { hasText: "New chat" }));
    await page.waitForFunction(kanbanShown);
    const pill = page.locator('.new-chat button[aria-label="Worktree"]');
    const listed = () => !!document.querySelector(".select-menu [role=option]");
    const picked = (label) => document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === label && !document.querySelector(".select-menu");
    const opened = [];
    const chosen = [];
    for (const label of ["task2", "task0", "task2", "task0"]) {
      opened.push(await timed(await clickOn(pill), listed));
      chosen.push(await timed(await clickOn(page.locator(".select-menu [role=option]", { hasText: label }).first()), picked, label));
      await idle();
    }
    within("the new chat page's worktree picker, opened", opened, SWITCH);
    within("another worktree, picked for the new chat", chosen, SWITCH);
  }

  // ---- making things: a message, a new chat, a new worktree's chat, a project, a chat's new name
  {
    // A chat's message shows numbered: "[text 3] " before it.
    const sent = (text) => [...document.querySelectorAll(".messages-inner .message")].at(-1)?.textContent.replace(/^\[text \d+\] /, "") === text;
    const send = async (n) => {
      const times = [];
      for (let i = 0; i < n; i++) {
        const text = `/tool bash {"command":"echo sent ${i}"}`;
        await page.fill(".thread-composer textarea", text);
        await sleep(100);
        times.push(await timed(key("Enter"), sent, text));
        await quiet();
        await idle();
      }
      return times;
    };
    await show(lightA);
    within("a message sent, in a short chat", await send(4), MAKE);
    await show(heavyB);
    within("a message sent, in a chat of 500 messages", await send(4), MAKE);

    const created = [];
    for (let i = 0; i < 4; i++) {
      // New chat, the Kanban; the worktree shown picked there.
      await click(page.locator(".sidebar-top .row-main", { hasText: "New chat" }));
      await page.waitForFunction(kanbanShown);
      await pickWorktree("task0");
      const text = `/tool bash {"command":"echo new ${i}"}`;
      await page.fill(".new-chat .composer textarea", text);
      await sleep(100);
      // A spec, as new chats start: the message its first item. Beside task0's chats, it's the task's agent: its row's the task's,
      // and its tab over the chat an agent's.
      created.push(
        await timed(
          key("Enter"),
          ([task, text]) =>
            document.querySelector(".tree .row.selected")?.dataset.title === task &&
            /^Agent \d+$/.test(document.querySelector(".main-header .main-tab-item.selected .label")?.textContent ?? "") &&
            [...document.querySelectorAll(".messages:not([hidden]) .spec-item .spec-text")].at(-1)?.textContent === text,
          [heavyA.title, text],
        ),
      );
      await quiet();
      await idle();
    }
    within("a new chat in a worktree, sent", created, MAKE);

    const heading = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("proj4")') });
    const pages = [];
    const answered = [];
    const madeIn = [];
    for (let i = 0; i < 3; i++) {
      await heading.hover();
      pages.push(await timed(await clickOn(heading.locator(".row-main")), () => !!document.querySelector(".new-chat .composer textarea") && document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === "New worktree"));
      await idle();
      const text = `Speed worktree ${i}`;
      await page.fill(".new-chat .composer textarea", text);
      await sleep(100);
      // Answered by its page, at once (quiet until the chat's made), named for it.
      const [pending, shown] = await timed(key("Enter"), [(title) => document.querySelector(".page-pending .bar-title")?.textContent === title, (title) => document.querySelector(".tree .row.selected")?.dataset.title === title], text);
      answered.push(pending);
      madeIn.push(shown);
      await quiet();
      await idle();
    }
    within("a project's Kanban, from its row", pages, SWITCH);
    within("a new worktree's chat, sent: answered, its page there at once", answered, SWITCH);
    within("a new worktree's chat, made (it waits on git)", madeIn, GIT);

    const menus = [];
    const projectsAnswered = [];
    const projectsMade = [];
    for (let i = 0; i < 3; i++) {
      const top = page.locator(".sidebar-top .row", { has: page.locator('.label:text-is("New chat")') });
      await top.hover();
      menus.push(await timed(await clickOn(top.locator('button[aria-label="More"]')), () => !!document.querySelector(".menu .menu-item")));
      await click(page.getByRole("menuitem", { name: /New project/ }));
      await click(page.getByRole("menuitem", { name: "Create GitHub repo" }));
      await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
      await page.keyboard.type(`Speed project ${i}`);
      // Answered at once: its row, and its page (quiet until it's made); made, its Kanban.
      const [answer, made] = await timed(
        key("Enter"),
        [
          (name) => [...document.querySelectorAll(".tree .row.depth-0 .label")].some((l) => l.textContent === name) && document.querySelector(".page-pending .bar-title")?.textContent === `Project ${name}`,
          (name) => document.querySelector(".kanban .bar-title")?.textContent === `Project ${name}`,
        ],
        `Speed project ${i}`,
      );
      projectsAnswered.push(answer);
      projectsMade.push(made);
      await idle();
    }
    within("New chat's ⋯ menu", menus, SWITCH);
    within("a new project, named: answered, its row and page there at once", projectsAnswered, SWITCH);
    // Made with a folder, a git repository and its GitHub one (a stand-in here), it waits on git.
    within("a new project, named: made (it waits on git)", projectsMade, GIT);

    // A project from a folder: the new chat page's project picker, Choose folder…, the folder picked (the dialog stands in).
    const added = [];
    for (const [i, dir] of ADDED.entries()) {
      await app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
      }, dir);
      await click(page.locator(".sidebar-top .row-main", { hasText: "New chat" }));
      await page.waitForFunction(() => !!document.querySelector(".new-chat .composer textarea"));
      await click(page.locator('.new-chat button[aria-label="Project"]'));
      await page.locator(".select-menu [role=option]").first().waitFor();
      added.push(
        await timed(
          await clickOn(page.locator(".select-menu [role=option]", { hasText: "Choose folder" })),
          (name) => document.querySelector('.new-chat button[aria-label="Project"]')?.textContent === name && [...document.querySelectorAll(".tree .row.depth-0 .label")].some((l) => l.textContent === name),
          `added${i}`,
        ),
      );
      await idle();
    }
    within("a project added from its folder", added, MAKE);

    // A chat's row's ⋯ Rename: one in a project without a folder (a task's agents have no rows).
    const renamed = [];
    let title = notes.title;
    for (let i = 0; i < 3; i++) {
      const chatRow = page.locator(`.tree .row[data-title="${title}"]`);
      await chatRow.hover();
      await click(chatRow.locator('button[aria-label="More"]'));
      await click(page.getByRole("menuitem", { name: /Rename/ }));
      await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
      title = `Notes one ${i + 1}`;
      await page.keyboard.press("Meta+A");
      await page.keyboard.type(title);
      renamed.push(await timed(key("Enter"), (t) => !!document.querySelector(`.tree .row[data-title="${t}"]`) && !document.querySelector(".tree .row-input"), title));
      await idle();
    }
    within("a chat renamed", renamed, MAKE);
  }

  check(logs.length === 0, "no errors or warnings in the console", logs);
  console.log(`\n${results.map((r) => `${r.what.slice(0, 86).padEnd(88)} median ${String(r.median).padStart(5)}ms  slowest ${String(r.worst).padStart(5)}ms`).join("\n")}`);
  closing = true;
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
