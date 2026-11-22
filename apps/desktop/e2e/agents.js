// Other coding agents' chats found on disk (Claude Code, Codex, OpenCode, Cursor, Copilot in VS
// Code), as tabs over the chat beside the worktree's own, the rest in its chat history, readable
// in the app. The fixtures sit where each agent keeps them, under a stand-in home folder.
// Usage: node e2e/agents.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "efficient-worktrees-e2e");
const WORK = path.join(TMP, "agents");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo"); // the repository's own checkout, which the app doesn't show
const REPO = path.join(WORK, "demo"); // its worktree "work", where most chats ran
const FEATURE = path.join(WORK, "demo-feature");
const LONG = path.join(WORK, "demo-" + "with-a-very-long-folder-name-".repeat(2) + "x");
const OTHER = path.join(WORK, "demo-other");
const HOME = path.join(WORK, "home");
const CLAUDE = path.join(HOME, ".claude");
const CODEX = path.join(HOME, ".codex");
const OPENCODE = path.join(HOME, ".local", "share", "opencode");
const CURSOR = path.join(HOME, "Library", "Application Support", "Cursor", "User");
const VSCODE = path.join(HOME, "Library", "Application Support", "Code", "User");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 15000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value || Date.now() - start > timeout) return value;
    await sleep(200);
  }
}

// ---- a repo with three worktrees, and a folder beside them that isn't one
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, path.join(MAIN, "src"), OTHER, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(MAIN, "src", "app.ts"), "export {};\n");
for (const args of [
  ["init", "-qb", "main"],
  ["add", "."],
  ["commit", "-qm", "init"],
  ["worktree", "add", "-q", "-b", "work", REPO],
  ["worktree", "add", "-q", "-b", "feature", FEATURE],
  ["worktree", "add", "-q", "-b", "long", LONG],
]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
console.log(`(long worktree path: ${LONG.length} characters)`);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
// One of the app's own chats, to line the others up against.
fs.mkdirSync(path.join(DATA, "threads"));
const appChat = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${appChat}.json`),
  JSON.stringify({ id: appChat, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "App chat", createdAt: 1, updatedAt: 1, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 1 }] }),
);

// ---- Claude Code's sessions
const now = Date.now();
const minutesAgo = (m) => now - m * 60_000;
const claudeDir = (cwd) => {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  // Long paths: cut at 200 characters, plus a hash.
  const dir = path.join(CLAUDE, "projects", name.length > 200 ? `${name.slice(0, 200)}-1a2b3c` : name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const stamp = (m) => new Date(minutesAgo(m)).toISOString();
const user = (cwd, text, extra = {}) => ({ type: "user", uuid: randomUUID(), timestamp: stamp(30), cwd, sessionId: "s", message: { role: "user", content: text }, ...extra });
const assistant = (cwd, content) => ({ type: "assistant", uuid: randomUUID(), timestamp: stamp(29), cwd, message: { role: "assistant", content } });
function claudeSession(cwd, entries, minutes, name = `${randomUUID()}.jsonl`) {
  const file = path.join(claudeDir(cwd), name);
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  fs.utimesSync(file, minutesAgo(minutes) / 1000, minutesAgo(minutes) / 1000);
  return file;
}
const loginId = randomUUID();
const loginFile = claudeSession(
  REPO,
  [
    { type: "mode", mode: "default", sessionId: loginId },
    user(REPO, "Fix the login bug", { timestamp: stamp(50) }),
    assistant(REPO, [{ type: "thinking", thinking: "hmm" }]),
    assistant(REPO, [{ type: "text", text: "I'll look." }]),
    assistant(REPO, [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm test" } }]),
    user(REPO, [{ type: "tool_result", tool_use_id: "toolu_1", content: "3 passing" }]),
    user(REPO, "a subagent's own prompt", { isSidechain: true }),
    assistant(REPO, [{ type: "text", text: "**Fixed** it." }]),
    { type: "custom-title", customTitle: "Fix login bug", sessionId: loginId },
  ],
  1,
  `${loginId}.jsonl`,
);
const parser = [user(REPO, "<command-name>/clear</command-name>"), user(path.join(REPO, "src"), "Explain the parser\nwith details")].map((e) => ({ ...e, cwd: path.join(REPO, "src") }));
claudeSession(path.join(REPO, "src"), parser, 3);
// Resumed earlier: Claude Code copied the session into a log of its own, which starts the same way.
claudeSession(path.join(REPO, "src"), [...parser, assistant(path.join(REPO, "src"), [{ type: "text", text: "An earlier copy." }])], 20);
const refactorId = randomUUID();
claudeSession(REPO, [{ type: "ai-title", aiTitle: "Refactor the API" }, user(REPO, "do the refactor", { timestamp: stamp(26) })], 5, `${refactorId}.jsonl`);
// Continued in a new log once it ran out of context: it starts from a summary under the same name, after
// file snapshots longer than the start the list reads.
const snapshot = { type: "file-history-snapshot", messageId: "m", snapshot: { files: "x".repeat(300_000) } };
claudeSession(
  REPO,
  [
    snapshot,
    { type: "ai-title", aiTitle: "Refactor the API" },
    { type: "system", subtype: "compact_boundary", uuid: randomUUID(), logicalParentUuid: randomUUID(), timestamp: stamp(6), cwd: REPO },
    user(REPO, "keep refactoring", { timestamp: stamp(6) }),
  ],
  5.5,
);
claudeSession(REPO, [{ type: "mode", mode: "default" }, user(REPO, "Caveat: local commands", { isMeta: true })], 0.5); // nothing typed: left out
claudeSession(REPO, [user(REPO, "a subagent log")], 0.5, "agent-abc123.jsonl"); // older versions' subagent logs: left out
claudeSession(FEATURE, [user(FEATURE, "Add the feature flag")], 2);
claudeSession(OTHER, [user(OTHER, "Not in a worktree")], 2); // its folder's name starts like demo's
claudeSession(LONG, [user(LONG, "Long path work")], 2);
// A long session: its name, but no message typed, in the start and end the list reads.
const toolResult = (n) => user(LONG, [{ type: "tool_result", tool_use_id: `t${n}`, content: "y".repeat(100_000) }]);
claudeSession(LONG, [{ type: "custom-title", customTitle: "Big named session" }, snapshot, user(LONG, "a typed message, in the middle"), ...[1, 2, 3, 4].map(toolResult)], 4);

// ---- Codex's threads: the newest database, and a log per thread
fs.mkdirSync(path.join(CODEX, "sessions"), { recursive: true });
const schema = `CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  source TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, name TEXT, updated_at_ms INTEGER)`;
function codexDb(file, rows) {
  const db = new DatabaseSync(path.join(CODEX, file));
  db.exec(schema);
  const insert = db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows) insert.run(r.id, r.rollout ?? "/nowhere.jsonl", Math.floor(minutesAgo(r.minutes + 20) / 1000), Math.floor(minutesAgo(r.minutes) / 1000), r.source ?? "vscode", r.cwd, r.title, r.archived ?? 0, r.name ?? null, minutesAgo(r.minutes));
  db.close();
}
const buildId = randomUUID();
const rollout = path.join(CODEX, "sessions", `rollout-${buildId}.jsonl`);
const item = (payload) => JSON.stringify({ timestamp: stamp(10), type: "response_item", payload });
fs.writeFileSync(
  rollout,
  [
    JSON.stringify({ timestamp: stamp(10), type: "session_meta", payload: { id: buildId, cwd: REPO } }),
    item({ type: "message", role: "developer", content: [{ type: "input_text", text: "<permissions>…</permissions>" }] }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /demo\n\nBe nice." }] }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n  <cwd>/demo</cwd>\n</environment_context>" }] }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "make the build faster" }] }),
    item({ type: "reasoning", summary: [] }),
    item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Looking at the config." }] }),
    item({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "npm run build" }), call_id: "c1" }),
    item({ type: "function_call_output", call_id: "c1", output: JSON.stringify({ output: "built in 2s", metadata: { exit_code: 0 } }) }),
    item({ type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: vite.config.ts\n@@\n-a\n+b\n*** End Patch", call_id: "c2" }),
    item({ type: "custom_tool_call_output", call_id: "c2", output: "Success." }),
    item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done: **2s** now." }] }),
  ].join("\n") + "\n",
);
fs.utimesSync(rollout, minutesAgo(2) / 1000, minutesAgo(2) / 1000);
codexDb("state_5.sqlite", [
  { id: buildId, rollout, cwd: REPO, title: "make the build faster", name: "Speed up the build", minutes: 2 },
  { id: randomUUID(), cwd: REPO, title: "write tests for utils", minutes: 4 },
  { id: randomUUID(), cwd: path.join(REPO, "src"), title: "fix the types", name: "Fix types", minutes: 6 },
  { id: randomUUID(), cwd: REPO, title: "archived one", name: "Archived thread", archived: 1, minutes: 1 },
  { id: randomUUID(), cwd: REPO, title: "", name: "Subagent thread", source: '{"subagent":{"thread_spawn":{}}}', minutes: 1 },
  { id: randomUUID(), cwd: FEATURE, title: "feature work", name: "Feature work in Codex", minutes: 3 },
]);
codexDb("state_4.sqlite", [{ id: randomUUID(), cwd: REPO, title: "old", name: "Old database thread", minutes: 0 }]);

// ---- OpenCode: its newer layout lists every session; one's messages are only in the older layout
fs.mkdirSync(OPENCODE, { recursive: true });
{
  const db = new DatabaseSync(path.join(OPENCODE, "opencode.db"));
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, directory TEXT NOT NULL, title TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);`);
  const session = db.prepare("INSERT INTO session_v2 VALUES (?, 'p', ?, ?, ?, ?, ?, ?)");
  session.run("ses_tidy", null, REPO, "OpenCode tidies the README", minutesAgo(45), minutesAgo(10), null);
  session.run("ses_older", null, path.join(REPO, "src"), "OpenCode older messages", minutesAgo(12), minutesAgo(12), null);
  session.run("ses_archived", null, REPO, "Archived OpenCode", minutesAgo(1), minutesAgo(1), minutesAgo(1));
  session.run("ses_child", "ses_tidy", REPO, "Child OpenCode", minutesAgo(1), minutesAgo(1), null);
  session.run("ses_untitled", null, FEATURE, null, minutesAgo(35), minutesAgo(13), null);
  session.run("ses_empty", null, FEATURE, null, minutesAgo(1), minutesAgo(1), null); // nothing sent: left out
  const said = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, 0, 0, ?)");
  said.run("m1", "ses_tidy", "user", 1, JSON.stringify({ text: "tidy the readme" }));
  said.run("m2", "ses_tidy", "assistant", 2, JSON.stringify({
    content: [
      { type: "reasoning", text: "thinking it over" },
      { type: "text", text: "Tidying." },
      { type: "tool", id: "tl1", name: "read", state: { status: "completed", input: { filePath: "README.md" }, content: [{ type: "text", text: "# Demo" }] } },
      { type: "tool", id: "tl2", name: "edit", state: { status: "error", input: { filePath: "README.md" }, content: [{ type: "text", text: "permission denied" }] } },
    ],
  }));
  said.run("m3", "ses_untitled", "user", 1, JSON.stringify({ text: "untitled but asked" }));
  const message = db.prepare("INSERT INTO message VALUES (?, 'ses_older', ?, 0, ?)");
  message.run("om1", 1, JSON.stringify({ role: "user" }));
  message.run("om2", 2, JSON.stringify({ role: "assistant" }));
  const part = db.prepare("INSERT INTO part VALUES (?, ?, 'ses_older', 0, 0, ?)");
  part.run("op1", "om1", JSON.stringify({ type: "text", text: "older question" }));
  part.run("op2", "om1", JSON.stringify({ type: "text", text: "a file it attached", synthetic: true }));
  part.run("op3", "om2", JSON.stringify({ type: "text", text: "Older answer." }));
  part.run("op4", "om2", JSON.stringify({ type: "tool", tool: "bash", callID: "cb1", state: { status: "completed", input: { command: "ls" }, output: "README.md" } }));
  db.close();
}

// ---- Cursor: each workspace lists its chats; the global database has them and their messages
function vscodeWorkspace(user, name, folder) {
  const dir = path.join(user, "workspaceStorage", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "workspace.json"), JSON.stringify({ folder: `file://${folder}` }));
  return dir;
}
function keyValues(file, table, rows) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE ${table} (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)`);
  const insert = db.prepare(`INSERT INTO ${table} VALUES (?, ?)`);
  for (const [key, value] of Object.entries(rows)) insert.run(key, JSON.stringify(value));
  db.close();
}
const composers = (list) => ({ "composer.composerData": { allComposers: list } });
keyValues(path.join(vscodeWorkspace(CURSOR, "ws-demo", REPO), "state.vscdb"), "ItemTable", composers([
  { composerId: "cur-parser", name: "Cursor fixes the parser", lastUpdatedAt: minutesAgo(7), createdAt: minutesAgo(28) },
  { composerId: "cur-old", name: "Old-format Cursor chat", lastUpdatedAt: minutesAgo(8) },
  { composerId: "cur-archived", name: "Archived Cursor", lastUpdatedAt: minutesAgo(1), isArchived: true },
  { composerId: "cur-draft", name: "Draft Cursor", lastUpdatedAt: minutesAgo(1), isDraft: true },
  { composerId: "cur-unnamed", lastUpdatedAt: minutesAgo(1) }, // never sent
]));
keyValues(path.join(vscodeWorkspace(CURSOR, "ws-feature", FEATURE), "state.vscdb"), "ItemTable", composers([
  { composerId: "cur-feature", name: "Cursor in feature", lastUpdatedAt: minutesAgo(14) },
]));
keyValues(path.join(vscodeWorkspace(CURSOR, "ws-other", OTHER), "state.vscdb"), "ItemTable", composers([
  { composerId: "cur-other", name: "Other folder Cursor", lastUpdatedAt: minutesAgo(1) },
]));
fs.mkdirSync(path.join(CURSOR, "globalStorage"), { recursive: true });
keyValues(path.join(CURSOR, "globalStorage", "state.vscdb"), "cursorDiskKV", {
  "composerData:cur-parser": { composerId: "cur-parser", fullConversationHeadersOnly: ["b1", "b2", "b3", "b4", "b5"].map((bubbleId, i) => ({ bubbleId, type: i ? 2 : 1 })) },
  "bubbleId:cur-parser:b1": { bubbleId: "b1", type: 1, text: "fix the parser" },
  "bubbleId:cur-parser:b2": { bubbleId: "b2", type: 2, thinking: { text: "hmm" } },
  "bubbleId:cur-parser:b3": {
    bubbleId: "b3", type: 2,
    toolFormerData: { toolCallId: "t1", name: "read_file_v2", params: JSON.stringify({ targetFile: "src/parser.ts" }), result: JSON.stringify({ contents: "export const parse = 1;" }), status: "completed" },
  },
  "bubbleId:cur-parser:b4": {
    bubbleId: "b4", type: 2,
    toolFormerData: { toolCallId: "t2", name: "run_terminal_command_v2", params: JSON.stringify({ command: "npm test" }), result: JSON.stringify({ output: "ok 1" }), status: "completed" },
  },
  "bubbleId:cur-parser:b5": { bubbleId: "b5", type: 2, text: "Fixed the **parser**." },
  "composerData:cur-old": {
    composerId: "cur-old",
    conversation: [{ bubbleId: "x1", type: 1, text: "hello old cursor" }, { bubbleId: "x2", type: 2, text: "Hi from old Cursor." }],
  },
});

// ---- Copilot in VS Code: a file per chat, the whole session (.json) or a start and changes to it (.jsonl)
const chats = path.join(vscodeWorkspace(VSCODE, "ws-code-demo", REPO), "chatSessions");
fs.mkdirSync(chats);
const chatFile = (name, content, minutes) => {
  fs.writeFileSync(path.join(chats, name), content);
  fs.utimesSync(path.join(chats, name), minutesAgo(minutes) / 1000, minutesAgo(minutes) / 1000);
};
chatFile("s1.json", JSON.stringify({
  version: 3, sessionId: "copilot-utils", creationDate: minutesAgo(40), lastMessageDate: minutesAgo(9), customTitle: "Explain utils",
  requests: [{
    requestId: "r1", timestamp: minutesAgo(9), message: { text: "explain utils" },
    response: [{ value: "Utils **help**. " }, { kind: "inlineReference", inlineReference: { path: `${REPO}/src/utils.ts` } }, { value: " is the file." }],
  }],
}), 9);
chatFile("s2.jsonl", [
  { kind: 0, v: { version: 3, sessionId: "copilot-tests", creationDate: minutesAgo(38), requests: [{ requestId: "r1", timestamp: minutesAgo(11), message: { text: "run the tests" }, response: [] }] } },
  { kind: 2, k: ["requests", 0, "response"], v: [{ kind: "toolInvocationSerialized", toolCallId: "c1", toolId: "run_in_terminal", invocationMessage: "Running `npm test`", pastTenseMessage: "Ran `npm test`", toolSpecificData: { kind: "terminal", commandLine: { original: "npm test" } }, isComplete: true }] },
  { kind: 2, k: ["requests", 0, "response"], v: [{ kind: "toolInvocationSerialized", toolCallId: "c2", toolId: "copilot_readFile", pastTenseMessage: { value: "Read [](file:///demo/src/app.ts), lines 1 to 20" }, isComplete: true }, { kind: "thinking", value: "ok" }, { value: "All **tests** pass." }] },
  { kind: 1, k: ["customTitle"], v: "Run the tests" },
].map((line) => JSON.stringify(line)).join("\n") + "\n", 11);
chatFile("s3.jsonl", JSON.stringify({ kind: 0, v: { version: 3, sessionId: "copilot-empty", requests: [] } }) + "\n", 1); // never sent

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    // Each agent's folders as they are by default, under the stand-in home.
    env: Object.fromEntries(
      Object.entries({ ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1300, 820));
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  // The column beside the chat starts open; these checks are about the chat's tabs at full width.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });

  /** The tabs over the chat, in order: "agent: title", or just the title for the app's own; the shown one starred. */
  const tabs = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".chat-tab")].map((tab) => {
        const key = tab.dataset.tab ?? "";
        const agent = key.includes(":") ? `${key.split(":")[0]}: ` : "";
        return `${agent}${tab.querySelector(".label")?.textContent ?? tab.querySelector("input")?.value}${tab.classList.contains("selected") ? " *" : ""}`;
      }),
    );
  /** The worktree's chat history, in order. */
  const history = async () => {
    await page.click('button[aria-label="Past chats"]');
    await page.locator(".chat-history").waitFor();
    const items = await page.evaluate(() =>
      [...document.querySelectorAll(".chat-history .menu-item")].map((item) => `${item.dataset.tab.includes(":") ? `${item.dataset.tab.split(":")[0]}: ` : ""}${item.querySelector(".label").textContent}`),
    );
    await page.keyboard.press("Escape");
    await page.locator(".chat-history").waitFor({ state: "detached" });
    return items;
  };
  const worktree = (label) => page.locator(".row.depth-1 .row-main", { has: page.locator(`.label:text-is("${label}")`) });
  const tab = (title) => page.locator(".chat-tab", { has: page.locator(`.label:text-is("${title}")`) });
  const shot = async (name, clip) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }, clip) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(clip)).toPNG().toString("base64"), clip);
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };

  // ---- each worktree's chats are tabs: the app's own and other agents' newest few, in the order they started
  check(
    JSON.stringify(await page.locator(".sidebar .row.depth-1 .label").allTextContents()) === JSON.stringify(["feature", "long", "work"]) &&
      (await page.locator(".sidebar .row").allTextContents()).every((text) => !/App chat|Fix login bug|Show/.test(text)),
    "the sidebar lists the worktrees, not the repository's own checkout, nor chats",
    await page.locator(".sidebar .row").allTextContents(),
  );
  await worktree("work").click();
  await page.locator('.chat-tab[data-tab^="claude:"]').first().waitFor({ timeout: 15000 });
  check(
    JSON.stringify(await tabs()) ===
      JSON.stringify([
        "App chat",
        "claude: Fix login bug *",
        "claude: Explain the parser",
        "claude: Refactor the API",
        "codex: write tests for utils",
        "codex: Speed up the build",
      ]),
    "a worktree’s tabs: its own chat, then other agents’ five newest, in the order they started; it opens on its newest",
    await tabs(),
  );
  check((await page.locator(".row.depth-1.selected .label").textContent()) === "work", "the worktree whose tabs show is selected in the sidebar");
  const mainHistory = await history();
  check(
    JSON.stringify(mainHistory) ===
      JSON.stringify([
        "codex: Fix types",
        "cursor: Cursor fixes the parser",
        "cursor: Old-format Cursor chat",
        "copilot: Explain utils",
        "opencode: OpenCode tidies the README",
        "copilot: Run the tests",
        "opencode: OpenCode older messages",
      ]),
    "the rest are in its chat history, every agent’s, newest first",
    mainHistory,
  );
  const everything = await page.evaluate(() => window.api.getAgentThreads("p-demo"));
  const named = (title) => everything.filter((t) => t.agent === "claude" && t.title === title);
  check(named("Explain the parser").length === 1, "a Claude Code session resumed into a log of its own shows once", named("Explain the parser"));
  check(
    named("Refactor the API").length === 1 && named("Refactor the API")[0].id === refactorId,
    "and one continued in a new log from a summary: as its newest log",
    named("Refactor the API"),
  );
  check(named("Big named session").length === 1, "a long session shows by its name though the parts read have no message typed", named("Big named session"));
  const found = everything.map((t) => t.title).join("|");
  check(
    !/Not in a worktree|Old database|Archived thread|Subagent thread|subagent log|Caveat|Archived OpenCode|Child OpenCode|Archived Cursor|Draft Cursor|Other folder Cursor/.test(found),
    "not other folders’ chats, older Codex databases, archived, draft or subagent chats, or ones with nothing sent",
    found,
  );
  const fitting = await page.evaluate(() => {
    const list = document.querySelector(".chat-tab-list");
    return { fade: list.dataset.fade, mask: getComputedStyle(list).maskImage };
  });
  check(fitting.fade === "" && fitting.mask === "none", "tabs that fit don't fade at either edge", fitting);
  await shot("light-tabs", { x: 0, y: 0, width: 1300, height: 260 });
  await page.evaluate(() => window.api.setTheme("dark"));
  await shot("dark-tabs", { x: 0, y: 0, width: 1300, height: 260 });
  await page.evaluate(() => window.api.setTheme("light"));

  await worktree("feature").click();
  await page.waitForFunction(() => document.querySelector(".row.depth-1.selected .label")?.textContent === "feature");
  await until(async () => (await tabs()).length === 4);
  check(
    JSON.stringify(await tabs()) ===
      JSON.stringify(["opencode: untitled but asked", "claude: Add the feature flag *", "codex: Feature work in Codex", "cursor: Cursor in feature"]),
    "clicking another worktree shows its tabs, on its newest chat; an untitled OpenCode session is named by its first message",
    await tabs(),
  );
  check((await page.locator('button[aria-label="Past chats"]').count()) === 0, "no Past chats button while every chat is a tab");
  const logos = { claude: "Claude", codex: "Codex", opencode: "opencode", cursor: "Cursor", copilot: "GithubCopilot" };
  const tabLogos = await page.evaluate(() =>
    [...document.querySelectorAll('.chat-tab[data-tab*=":"]')].map((t) => {
      const icon = t.querySelector(".agent-icon svg");
      return {
        agent: t.dataset.tab.split(":")[0],
        logo: icon?.querySelector("title")?.textContent,
        fill: icon && getComputedStyle(icon.querySelector("path")).fill,
        text: getComputedStyle(t).color,
      };
    }),
  );
  check(
    tabLogos.length === 4 && tabLogos.every((t) => t.logo === logos[t.agent]),
    "each other agent’s tab has its logo",
    tabLogos,
  );
  check(
    tabLogos.every((t) => (t.agent === "claude" ? t.fill === "rgb(217, 119, 87)" : t.fill === t.text)),
    "Claude’s in its orange, the others in the tab’s text color",
    tabLogos,
  );

  // ---- back on the first worktree: its newest chat, a Claude Code one
  await worktree("work").click();
  await page.waitForFunction(() => document.querySelector(".chat-tab.selected .label")?.textContent === "Fix login bug");
  await page.locator(".reply").first().waitFor({ timeout: 10000 });
  const claudeView = await page.evaluate(() => ({
    users: [...document.querySelectorAll(".message")].map((m) => m.textContent),
    replies: [...document.querySelectorAll(".reply")].map((r) => r.textContent),
    tools: [...document.querySelectorAll(".tool-call-title")].map((t) => t.textContent),
    bold: document.querySelector(".reply strong")?.textContent,
    composer: document.querySelectorAll(".composer").length,
  }));
  check((await tabs()).includes("claude: Fix login bug *"), "a worktree opens on its newest chat", await tabs());
  check(JSON.stringify(claudeView.users) === JSON.stringify(["Fix the login bug"]), "what the user typed (not subagents’ prompts)", claudeView.users);
  check(
    JSON.stringify(claudeView.tools) === JSON.stringify(["Run npm test"]) && claudeView.replies.length === 1 && claudeView.replies[0].includes("I'll look.") && claudeView.bold === "Fixed",
    "the reply: its text as Markdown and its tool calls, in one block",
    claudeView,
  );
  check(claudeView.composer === 0, "only to read: no reply box");
  await page.locator(".tool-call-head").first().click();
  check((await page.locator(".tool-call-body").first().textContent()).includes("3 passing"), "a tool call opens to its result");
  await shot("light-claude-chat", undefined);

  // ---- it follows the session as it goes on
  fs.appendFileSync(
    loginFile,
    [user(REPO, "Now add a test"), assistant(REPO, [{ type: "text", text: "Added one." }]), { type: "custom-title", customTitle: "Fix login bug and test it", sessionId: loginId }]
      .map((e) => JSON.stringify(e))
      .join("\n") + "\n",
  );
  // Kept, not drawn again, when the chat grows.
  await page.evaluate(() => (document.querySelector(".reply").dataset.mark = "kept"));
  const followed = await until(() => page.evaluate(() => document.querySelector(".messages").textContent.includes("Added one.")), 20000);
  check(followed, "new messages show up while it’s open");
  const renamed = await until(async () => (await tabs()).includes("claude: Fix login bug and test it *"), 15000);
  check(renamed, "and a new name on its tab", await tabs());
  check((await tabs()).indexOf("claude: Fix login bug and test it *") === 1, "which stays where it was, though it’s now the newest", await tabs());
  check(
    (await page.evaluate(() => document.querySelector(".reply").dataset.mark)) === "kept" && (await page.locator(".message").count()) === 2,
    "only what was added is drawn: the earlier reply stays as it was",
  );

  // ---- reading a Codex chat, while Codex holds its database locked for a moment
  const lock = new DatabaseSync(path.join(CODEX, "state_5.sqlite"));
  lock.exec("BEGIN EXCLUSIVE");
  const blocked = (() => {
    const reader = new DatabaseSync(path.join(CODEX, "state_5.sqlite"), { readOnly: true });
    try {
      reader.prepare("SELECT id FROM threads").all();
      return false;
    } catch (err) {
      return /locked/.test(String(err));
    } finally {
      reader.close();
    }
  })();
  const whileLocked = await page.evaluate(() => window.api.getAgentThreads("p-demo"));
  check(
    blocked && whileLocked.filter((t) => t.agent === "codex").length === 4,
    "Codex’s chats stay found while its database is locked for a moment",
    { blocked, titles: whileLocked.map((t) => t.title) },
  );
  await tab("Speed up the build").locator(".chat-tab-main").click();
  await page.waitForFunction(() => document.querySelector(".chat-tab.selected .label")?.textContent === "Speed up the build");
  await page.locator(".tool-group").first().waitFor({ timeout: 10000 });
  const group = await page.locator(".tool-group-title").textContent();
  check(group === "Ran a command, edited a file", "its two calls in a row: one closed line saying what they did", group);
  await shot("light-codex-closed", undefined);
  await page.locator(".tool-group-head").click();
  const codexView = await page.evaluate(() => ({
    users: [...document.querySelectorAll(".message")].map((m) => m.textContent),
    tools: [...document.querySelectorAll(".tool-call-title")].map((t) => t.textContent),
    text: document.querySelector(".reply").textContent,
  }));
  check(JSON.stringify(codexView.users) === JSON.stringify(["make the build faster"]), "a Codex chat: what the user typed, not the folder and AGENTS.md Codex adds", codexView.users);
  check(
    JSON.stringify(codexView.tools) === JSON.stringify(["Run npm run build", "Edit vite.config.ts"]) && codexView.text.includes("Looking at the config.") && codexView.text.includes("Done: 2s now."),
    "its replies and tool calls",
    codexView,
  );
  await page.locator(".tool-call-head").first().click();
  check((await page.locator(".tool-call-body").first().textContent()).includes("built in 2s"), "with the command’s output");
  lock.exec("ROLLBACK");
  lock.close();
  await shot("light-codex-chat", undefined);

  // ---- the other agents' chats, from the history: each becomes a tab
  /** Opens an agent chat from the history; what it says, with its runs of tool calls opened. */
  const readChat = async (title) => {
    await page.click('button[aria-label="Past chats"]');
    await page.locator(".chat-history .menu-item", { hasText: title }).click();
    await page.waitForFunction((t) => document.querySelector(".chat-tab.selected .label")?.textContent === t, title);
    await page.locator(".reply").first().waitFor({ timeout: 10000 });
    const groups = await page.locator(".tool-group-title").allTextContents();
    for (const head of await page.locator(".tool-group-head").all()) await head.click();
    return page.evaluate(
      (groups) => ({
        users: [...document.querySelectorAll(".message")].map((m) => m.textContent),
        groups,
        tools: [...document.querySelectorAll(".tool-call-title")].map((t) => t.textContent),
        failed: [...document.querySelectorAll(".tool-call.failed .tool-call-title")].map((t) => t.textContent),
        text: [...document.querySelectorAll(".reply .markdown")].map((m) => m.textContent.trim()),
      }),
      groups,
    );
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let chat = await readChat("Cursor fixes the parser");
  check(
    same(chat.users, ["fix the parser"]) && same(chat.groups, ["Read a file, ran a command"]) && same(chat.tools, ["Read src/parser.ts", "Run npm test"]) && same(chat.text, ["Fixed the parser."]),
    "Cursor: what the user asked, the reply, its tool calls as one line",
    chat,
  );
  await shot("light-cursor-chat", undefined);
  chat = await readChat("Old-format Cursor chat");
  check(same(chat.users, ["hello old cursor"]) && same(chat.text, ["Hi from old Cursor."]), "and chats from before Cursor kept each message on its own", chat);
  chat = await readChat("Run the tests");
  check(
    same(chat.users, ["run the tests"]) &&
      same(chat.groups, ["Ran a command, used a tool"]) &&
      same(chat.tools, ["In the terminal: npm test", "Read app.ts, lines 1 to 20"]) &&
      same(chat.text, ["All tests pass."]),
    "Copilot: a chat put back together from its changes, tools VS Code names in its own words",
    chat,
  );
  chat = await readChat("Explain utils");
  check(same(chat.users, ["explain utils"]) && same(chat.text, ["Utils help. utils.ts is the file."]), "and its single-file chats, a reply's pieces as one text", chat);
  chat = await readChat("OpenCode tidies the README");
  check(
    same(chat.users, ["tidy the readme"]) &&
      same(chat.groups, ["Read a file, edited a file"]) &&
      same(chat.tools, ["Read README.md", "Edit README.md"]) &&
      same(chat.failed, ["Edit README.md"]) &&
      same(chat.text, ["Tidying."]),
    "OpenCode: the reply and its tool calls, a failed one marked",
    chat,
  );
  chat = await readChat("OpenCode older messages");
  check(same(chat.users, ["older question"]) && same(chat.tools, ["Run ls"]) && same(chat.text, ["Older answer."]), "and sessions whose messages are in its older layout (not what it attached)", chat);
  check(
    same(await tabs(), [
      "App chat",
      "claude: Fix login bug and test it",
      "opencode: OpenCode tidies the README",
      "copilot: Explain utils",
      "copilot: Run the tests",
      "claude: Explain the parser",
      "cursor: Cursor fixes the parser",
      "claude: Refactor the API",
      "codex: write tests for utils",
      "codex: Speed up the build",
      "opencode: OpenCode older messages *",
      "cursor: Old-format Cursor chat",
    ]),
    "chats opened from the history are tabs now, in the order they started",
    await tabs(),
  );
  check(same(await history(), ["codex: Fix types"]), "and out of the history", await history());
  await shot("light-many-tabs", { x: 0, y: 0, width: 1300, height: 260 });
  const fades = await page.evaluate(async () => {
    const list = document.querySelector(".chat-tab-list");
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const at = async (x) => {
      list.scrollLeft = x;
      await frames();
      return list.dataset.fade;
    };
    const end = list.scrollWidth - list.clientWidth;
    return { overflowing: end > 0, atStart: await at(0), between: await at(end / 2), atEnd: await at(end) };
  });
  check(
    fades.overflowing && fades.atStart === "end" && fades.between === "both" && fades.atEnd === "start",
    "tabs that don't fit fade only at an edge with more tabs past it",
    fades,
  );

  // ---- closing tabs: the ×, a middle click, or the right-click menu
  await tab("OpenCode older messages").hover();
  await tab("OpenCode older messages").locator(".chat-tab-close").click();
  await page.waitForFunction(() => document.querySelector(".chat-tab.selected .label")?.textContent === "OpenCode tidies the README");
  check(!(await tabs()).some((t) => t.includes("OpenCode older messages")), "× closes a tab, going back to the one shown before it", await tabs());
  await tab("Old-format Cursor chat").click({ button: "middle" });
  await until(async () => !(await tabs()).some((t) => t.includes("Old-format Cursor chat")));
  check(
    !(await tabs()).some((t) => t.includes("Old-format")) && (await tabs()).includes("opencode: OpenCode tidies the README *"),
    "a middle click closes one too, leaving the shown one",
    await tabs(),
  );
  await tab("Refactor the API").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close" }).click();
  await until(async () => !(await tabs()).some((t) => t.includes("Refactor the API")));
  check(!(await tabs()).some((t) => t.includes("Refactor the API")), "and the right-click menu’s Close", await tabs());
  check(
    same(await history(), ["claude: Refactor the API", "codex: Fix types", "cursor: Old-format Cursor chat", "opencode: OpenCode older messages"]),
    "closed ones go back to the history, newest first",
    await history(),
  );
  const saved = (await page.evaluate(() => window.api.getState())).agentTabs;
  check(
    saved["opencode:ses_older"] === false && saved["cursor:cur-old"] === false && Object.entries(saved).some(([key, open]) => key.startsWith("claude:") && open === false) && saved["cursor:cur-parser"] === true,
    "which tabs were opened and closed is saved",
    saved,
  );
  await page.reload();
  await page.locator(".chat-tab").first().waitFor();
  await worktree("work").click();
  await until(async () => (await tabs()).some((t) => t.includes("Cursor fixes the parser")));
  check(
    !(await tabs()).some((t) => /Refactor the API|Old-format|OpenCode older/.test(t)) && (await tabs()).some((t) => t.includes("Cursor fixes the parser")),
    "and kept after the app reloads",
    await tabs(),
  );

  {
    // OpenCode before its newer layout: sessions are listed from the older one.
    const oldHome = path.join(WORK, "old-opencode-home");
    fs.mkdirSync(path.join(oldHome, ".local", "share", "opencode"), { recursive: true });
    const db = new DatabaseSync(path.join(oldHome, ".local", "share", "opencode", "opencode.db"));
    db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER);
      CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
      CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);
      INSERT INTO session VALUES ('s-old', NULL, '${REPO}', 'From older OpenCode', 4, 5, NULL);
      INSERT INTO message VALUES ('mo', 's-old', 1, 1, '{"role":"user"}');
      INSERT INTO part VALUES ('po', 'mo', 's-old', 1, 1, '{"type":"text","text":"old layout question"}');`);
    db.close();
    const saved = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
    process.env.HOME = oldHome;
    delete process.env.XDG_DATA_HOME;
    const chats = require(path.join(APP, "dist", "main", "chats", "index.js"));
    const found = await chats.findAgentThreads([REPO]);
    const messages = await chats.readAgentThread("opencode", "s-old");
    Object.assign(process.env, saved.XDG_DATA_HOME === undefined ? { HOME: saved.HOME } : saved);
    check(
      found.some((t) => t.agent === "opencode" && t.title === "From older OpenCode" && t.createdAt === 4) && messages[0]?.text === "old layout question",
      "OpenCode from before its newer layout: found and read too",
      { found, messages },
    );
  }

  // ---- the terminal and new chats go to the agent chat’s worktree
  await worktree("feature").click();
  await tab("Feature work in Codex").locator(".chat-tab-main").click();
  await page.waitForFunction(() => document.querySelector(".chat-tab.selected .label")?.textContent === "Feature work in Codex");
  // The column's terminal tab, there: its shell is in the agent chat's worktree.
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  if ((await page.locator(".side-new").count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
  await page.click('.side-new-option:has-text("Terminal")');
  await page.locator(".side-body .terminal-view .xterm").waitFor({ timeout: 10000 });
  await page.locator(".side-body .terminal-view").click();
  await page.keyboard.type("pwd\n");
  let where = "";
  for (let i = 0; i < 100 && !where.includes("demo-feature"); i++) {
    await sleep(100);
    where = await page.locator(".terminal-view .xterm-rows").innerText();
  }
  check(where.includes("demo-feature"), "the terminal is the agent chat’s worktree’s", where.slice(-200));
  await page.locator(".chat-tabs button[aria-label='New chat']").click();
  const target = await page.getByRole("combobox", { name: "Worktree" }).textContent();
  check(target.includes("feature"), "and a new chat starts in it", target);
  check((await tabs()).at(-1) === "New chat *" && (await tabs()).length === 5, "as a tab after its chats", await tabs());

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
