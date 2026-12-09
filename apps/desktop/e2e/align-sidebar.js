// Alignment to the pixel, in light and dark. In the sidebar's rows (projects, tasks, chats, at every depth: a
// task's agents have none, being its tabs) icons, dots, the replying spinner, carets and line counts sit on the
// middle of their name's lowercase letters, nested rows' icons under their parents' names, and the
// buttons at a row's end are one size, evenly spaced. The title bar, the header's buttons under it, menus,
// tooltips, the new chat page's suggestions, dialogs and Settings sit on whole pixels, their icons on
// their words' lowercase letters too; renaming in place keeps the name where it was.
// Text's lowercase middle: its baseline (a marker on it) less half the font's x-height (canvas).
// Usage: node e2e/align-sidebar.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "align-sidebar");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const MAIN = path.join(WORK, "demo");
const TASK = path.join(WORK, "demo-task");
const API = path.join(WORK, "demo-api");
const UI = path.join(WORK, "demo-ui");
const FEATURE = path.join(WORK, "demo-feature");
const DIRTY = path.join(WORK, "demo-dirty");
const FRESH = path.join(WORK, "demo-fresh");
/** How far an icon's middle may be from its words' lowercase letters' middle, and other things that should line up. */
const NEAR = 0.5;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

// ---- a project with a task, its two branches and their agents, worktrees with pull requests (their next step) and line counts
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, HOME, MAIN]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"]) delete env[key];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
write(path.join(MAIN, "README.md"), "# Demo\nA line\nAnother line\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
git(MAIN, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(MAIN, "worktree", "add", "-qb", "task", TASK);
write(path.join(TASK, "plan.md"), "# Plan\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Plan");
// A branch with work its task hasn't taken in (the task's next step: merging it), and one with lines uncommitted.
git(MAIN, "worktree", "add", "-qb", "task-api", API, "task");
write(path.join(API, "api.ts"), "export {};\n");
git(API, "add", ".");
git(API, "commit", "-qm", "API");
git(MAIN, "worktree", "add", "-qb", "task-ui", UI, "task");
write(path.join(UI, "ui.ts"), Array.from({ length: 24 }, (_, i) => `export const a${i} = ${i};`).join("\n") + "\n");
write(path.join(UI, "README.md"), "# Demo\nA line\n");
git(MAIN, "worktree", "add", "-qb", "feature", FEATURE);
write(path.join(FEATURE, "port.ts"), "export const port = 3000;\n");
git(FEATURE, "add", ".");
git(FEATURE, "commit", "-qm", "Port");
git(MAIN, "worktree", "add", "-qb", "dirty", DIRTY);
write(path.join(DIRTY, "big.txt"), Array.from({ length: 1240 }, (_, i) => `line ${i}`).join("\n") + "\n");
write(path.join(DIRTY, "README.md"), "# Demo\n");
git(MAIN, "worktree", "add", "-qb", "fresh", FRESH);
write(path.join(FRESH, "notes.md"), "fresh work\n");
git(FRESH, "add", ".");
git(FRESH, "commit", "-qm", "Fresh");

// Pull requests from a fake gh, made after the worktrees so they count as theirs: two on feature, a draft on task-ui.
const later = new Date(Date.now() + 1000_000).toISOString();
const pr = (number, headRefName, state, title, isDraft = false) => ({
  number,
  title,
  url: `https://github.com/acme/demo/pull/${number}`,
  state,
  isDraft,
  author: { login: "octo" },
  headRefName,
  createdAt: later,
  isCrossRepository: false,
});
write(path.join(WORK, "gh.json"), JSON.stringify([pr(7, "feature", "OPEN", "Read the port from the environment"), pr(4, "feature", "MERGED", "An earlier change"), pr(8, "task-ui", "OPEN", "UI polish", true)]));
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "list") process.stdout.write(require("fs").readFileSync(${JSON.stringify(path.join(WORK, "gh.json"))}, "utf8"));
// Signed in, so the app opens rather than its page to sign in on.
else if (args[0] === "auth" && args[1] === "token") process.stdout.write("gho_standin\\n");
else { process.stderr.write("not faked\\n"); process.exit(1); }
`,
  { mode: 0o755 },
);
// A small models.dev catalog (--mock-ai never fetches one): providers to connect, one with several ways of signing in.
const model = (name) => ({ name, tool_call: true });
write(
  path.join(WORK, "api.json"),
  JSON.stringify({
    anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-sonnet-5-5": model("Claude Sonnet 5.5") } },
    openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: { "gpt-4o": model("GPT-4o") } },
    "amazon-bedrock": {
      id: "amazon-bedrock",
      name: "Amazon Bedrock",
      env: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION", "AWS_BEARER_TOKEN_BEDROCK"],
      npm: "@ai-sdk/amazon-bedrock",
      models: { "us.anthropic.claude-opus-5-5": model("Claude Opus 5.5 (US)") },
    },
  }),
);
// A project's env variable, saved as the fake encryptor (--mock-ai) keeps it.
write(path.join(DATA, "env-vars.json"), JSON.stringify({ "p-demo": { DATABASE_URL: Buffer.from("secret").toString("base64") } }));
// Its worktrees are where Dispatch makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
write(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-demo", name: "demo", path: MAIN },
    { id: "p-notes", name: "Notes" },
  ]),
);
write(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-demo", "p-notes"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [API]: TASK, [UI]: TASK } }));
let n = 0;
/** A chat: waiting on the user (its last reply says so), unread, or closed. */
const thread = (projectId, worktreePath, title, { minutesAgo = 30, waiting, unread, archived } = {}) => {
  const id = `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const at = Date.now() - minutesAgo * 60_000;
  const reply = waiting
    ? { parts: [{ type: "tool-ask_user_text", toolCallId: `w-${n}`, state: "output-available", input: { awaiting: waiting }, output: { shown: true } }], text: "" }
    : { text: "Sure." };
  const t = {
    id,
    projectId,
    worktreePath,
    worktreeLabel: worktreePath ? path.basename(worktreePath).replace("demo-", "") : "",
    title,
    createdAt: at,
    updatedAt: at + 1000,
    readAt: unread ? at + 500 : at + 2000,
    model: "claude-sonnet-5-5",
    messages: [
      { id: `u-${id}`, role: "user", text: title, createdAt: at },
      { id: `a-${id}`, role: "assistant", createdAt: at + 1000, ...reply },
    ],
    ...(archived ? { archivedAt: at + 3000 } : {}),
  };
  write(path.join(DATA, "threads", `${id}.json`), JSON.stringify(t));
  return t;
};
const T = {
  plan: thread("p-demo", TASK, "Plan the work", { minutesAgo: 90 }),
  tests: thread("p-demo", TASK, "Write the tests", { minutesAgo: 80 }),
  old: thread("p-demo", TASK, "An old idea", { minutesAgo: 70, archived: true }),
  api: thread("p-demo", API, "Build the API", { minutesAgo: 60, waiting: "Pick a database" }),
  schema: thread("p-demo", API, "Check the schema", { minutesAgo: 55 }),
  ui: thread("p-demo", UI, "Polish the UI", { minutesAgo: 50, unread: true }),
  feature: thread("p-demo", FEATURE, "Port from env", { minutesAgo: 40, waiting: "Review the plan" }),
  dirty: thread("p-demo", DIRTY, "Big change", { minutesAgo: 35, unread: true }),
  fresh: thread("p-demo", FRESH, "Fresh work", { minutesAgo: 34 }),
  folderless: thread("p-demo", null, "From before the folder", { minutesAgo: 33, unread: true }),
  notes: thread("p-notes", null, "Meeting notes", { minutesAgo: 32 }),
  ideas: thread("p-notes", null, "Ideas", { minutesAgo: 31, unread: true }),
  loose: thread(null, null, "A loose chat", { minutesAgo: 30, waiting: "Say which one" }),
};
// Claude Code's sessions in the task's folder: in its Past chats, and suggested on its new chat page.
const claudeSession = (cwd, title, minutes) => {
  const id = randomUUID();
  // Long paths are cut at 200 characters, plus a hash, as Claude Code does.
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const file = path.join(HOME, ".claude", "projects", name.length > 200 ? `${name.slice(0, 200)}-1a2b3c` : name, `${id}.jsonl`);
  const stamp = new Date(Date.now() - minutes * 60_000).toISOString();
  const entries = [
    { type: "user", uuid: randomUUID(), timestamp: stamp, cwd, sessionId: id, message: { role: "user", content: title } },
    { type: "assistant", uuid: randomUUID(), timestamp: stamp, cwd, message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
    { type: "custom-title", customTitle: title, sessionId: id },
  ];
  write(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  fs.utimesSync(file, (Date.now() - minutes * 60_000) / 1000, (Date.now() - minutes * 60_000) / 1000);
};
claudeSession(TASK, "Fix the login bug", 20);
claudeSession(TASK, "Refactor the API", 25);

// ---- in the page: boxes, and text's baseline (a marker on it) and lowercase letters' middle (the font's x-height)
function install() {
  const c2d = document.createElement("canvas").getContext("2d");
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.right, b: r.bottom };
  };
  function text(el) {
    if (!el) return null;
    const s = getComputedStyle(el);
    const marker = document.createElement("span");
    marker.style.cssText = "display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline";
    el.appendChild(marker);
    const baseline = marker.getBoundingClientRect().bottom;
    marker.remove();
    c2d.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const range = document.createRange();
    range.selectNodeContents(el);
    return {
      text: el.textContent.slice(0, 30),
      baseline,
      xMid: baseline - c2d.measureText("x").actualBoundingBoxAscent / 2,
      capMid: baseline - c2d.measureText("H").actualBoundingBoxAscent / 2,
      digitMid: baseline - c2d.measureText("0").actualBoundingBoxAscent / 2,
      left: range.getBoundingClientRect().left,
      box: box(el),
    };
  }
  /** A row's or an item's leading icon: an svg, an agent's logo, a dot's slot. */
  const iconOf = (el) => {
    const first = el?.firstElementChild;
    return first && first.matches("svg, .agent-icon, .row-dot") ? first : null;
  };
  window.__align = { box, text, iconOf };
}

function sidebarRows() {
  const { box, text, iconOf } = window.__align;
  return [...document.querySelectorAll(".sidebar .row")].map((row) => {
    const main = row.querySelector(":scope > .row-main");
    const icon = iconOf(main);
    const activity = main?.querySelector(":scope > .activity");
    const counts = row.querySelector(":scope > .line-counts");
    const action = row.querySelector(":scope > .pr-action");
    return {
      name: main?.querySelector(".label")?.textContent.slice(0, 30),
      depth: Number(/depth-(\d)/.exec(row.className)?.[1] ?? 0),
      heading: !!main?.querySelector(".label.heading"),
      where: row.closest(".sidebar-top") ? "top" : row.closest(".sidebar-bottom") ? "bottom" : "tree",
      row: box(row),
      icon: icon && !icon.matches(".row-dot") ? box(icon) : null,
      slot: icon?.matches(".row-dot") ? box(icon) : null,
      // A chat's state in its icon's place: a dot, or the replying spinner (its slot's box, not the turning icon's).
      dot: icon?.matches(".row-dot") && icon.querySelector(".activity") ? { kind: icon.querySelector(".activity").className.replace("activity ", ""), box: box(icon.querySelector(".activity")) } : null,
      label: text(main?.querySelector(":scope > .label")),
      caret: box(row.querySelector(":scope > .row-caret > .caret")),
      // A spinner turns: its slot's box, not the turning icon's.
      activity: activity && { kind: activity.className.replace("activity ", ""), box: box(activity) },
      counts: counts && { box: box(counts), added: text(counts.querySelector(".added")), removed: text(counts.querySelector(".removed")) },
      action: action && { kind: action.dataset.kind, box: box(action), svg: box(action.querySelector("svg")) },
      buttons: [...row.querySelectorAll(":scope > .row-buttons > button")].map((b) => ({ label: b.getAttribute("aria-label"), box: box(b), svg: box(b.querySelector("svg")) })),
      // Its buttons' gap, between one and the next.
      gap: row.querySelector(":scope > .row-buttons") ? parseFloat(getComputedStyle(row.querySelector(":scope > .row-buttons")).columnGap) || 0 : null,
    };
  });
}

function bars() {
  const { box, text } = window.__align;
  const bar = (el) =>
    el && {
      box: box(el),
      border: parseFloat(getComputedStyle(el).borderBottomWidth),
      buttons: [...el.querySelectorAll(":scope > .icon-button, :scope > .panel-toggles > .icon-button")].map((b) => ({
        label: b.getAttribute("aria-label"),
        box: box(b),
        look: box(b.querySelector(".tab-add-look")),
        svg: box(b.querySelector("svg")),
      })),
    };
  return {
    title: bar(document.querySelector(".page-title")),
    header: bar(document.querySelector(".main-header")),
    side: bar(document.querySelector(".side-tabs")),
  };
}

function menus() {
  const { box, text, iconOf } = window.__align;
  return [...document.querySelectorAll(".menu")].map((menu) => ({
    box: box(menu),
    items: [...menu.querySelectorAll(".menu-item")].map((item) => ({
      name: item.querySelector(".label")?.textContent.slice(0, 30),
      box: box(item),
      icon: box(iconOf(item)),
      label: text(item.querySelector(".label")),
      key: text(item.querySelector(".menu-key")),
    })),
  }));
}

function tooltips() {
  const { box, text } = window.__align;
  return [...document.querySelectorAll(".tooltip")].map((tip) => {
    const lines = tip.querySelector(".tip-list") ? [...tip.querySelector(".tip-list").children].map(text) : [text(tip)];
    return { content: tip.textContent.slice(0, 40), box: box(tip), lines, keys: text(tip.querySelector(".tip-keys")) };
  });
}

function newChat() {
  const { box, text } = window.__align;
  const list = document.querySelector(".new-chat-agents");
  const textarea = document.querySelector(".new-chat .composer textarea");
  return (
    list && {
      head: text(list.querySelector(".new-chat-agents-head")),
      items: [...list.querySelectorAll(".new-chat-agent")].map((b) => ({ box: box(b), icon: box(b.querySelector(".agent-icon")), label: text(b.querySelector(".label")) })),
      textLeft: textarea.getBoundingClientRect().left + parseFloat(getComputedStyle(textarea).paddingLeft),
      pillIcon: box(document.querySelector(".new-chat .composer-footer .pill svg")),
    }
  );
}

function dialogs() {
  const { box, text, iconOf } = window.__align;
  const alert = document.querySelector(".alert");
  const m = document.querySelector(".page.settings");
  // The section scrolled to: the one at the top of the page of them, just under its top fade (its scroll padding).
  const view = m?.querySelector(".settings-page");
  const padding = view ? parseFloat(getComputedStyle(view).scrollPaddingTop) || 0 : 0;
  const page = view && [...view.querySelectorAll(".settings-section")].find((s) => {
    const top = s.getBoundingClientRect().top - view.getBoundingClientRect().top;
    return top > -1 && top < padding + 1;
  });
  const folder = page?.querySelector(".project-folder-setting");
  const head = m?.querySelector(".connect-head");
  return {
    alert: alert && { box: box(alert), buttons: [...alert.querySelectorAll(".alert-buttons .button")].map(box) },
    settings: m && {
      box: box(m),
      pageBack: { box: box(m.querySelector(".page-back")), icon: box(m.querySelector(".page-back svg")), label: text(m.querySelector(".page-back .label")) },
      newChat: box(document.querySelector(".sidebar-top .row")),
      column: box(m.querySelector(".page-nav")),
      sidebar: box(document.querySelector(".sidebar")),
      nav: [...m.querySelectorAll(".settings-nav-item")].map((i) => ({ box: box(i), icon: box(iconOf(i)), label: text(i.querySelector(".label")) })),
      closed: [...(page?.querySelectorAll(".archived li") ?? [])].map((li) => ({ label: text(li.querySelector(".label")), svgs: [...li.querySelectorAll(".icon-button svg")].map(box) })),
      folder: folder && { icons: [...folder.querySelectorAll(":scope > svg, :scope > .icon-button svg")].map(box), name: text(folder.querySelector(".folder-name")), label: text(folder.closest(".setting").querySelector(".setting-label")) },
      envVars: [...(page?.querySelectorAll(".env-vars li") ?? [])].map((li) => ({ box: box(li), icons: [...li.querySelectorAll("svg")].map(box), name: text(li.querySelector(".env-var-name")) })),
      back: head && { svg: box(head.querySelector(".icon-button svg")), title: text(head.querySelector(".connect-title")), column: text(page.querySelector(".setting-label"))?.left },
      methods: [...m.querySelectorAll(".connect-method")].map((l) => ({ radio: box(l.querySelector(".radio")), label: text(l.querySelector(":scope > span")) })),
    },
  };
}

// ---- what's off, by the rules: each a list of what's off and by how much, empty when all's well
const r2 = (v) => +v.toFixed(2);
const frac = (v) => Math.abs(v - Math.round(v)) > 0.01;
/** Icons beside words, [what, icon's box, words' metrics]: those whose middle is off the lowercase letters' by more than NEAR. */
const offCenter = (pairs) => pairs.filter(([, icon, t]) => icon && t && Math.abs(icon.cy - t.xMid) > NEAR).map(([what, icon, t]) => `${what}: ${r2(icon.cy - t.xMid)}`);
/** Boxes, [what, box, axes]: those not on whole pixels; across too, unless they follow words, whose widths are any. */
const offPixels = (boxes) =>
  boxes.filter(([, b, axes = "xywh"]) => b && [...axes].some((k) => frac(b[k]))).map(([what, b, axes = "xywh"]) => `${what}: ${[...axes].filter((k) => frac(b[k])).map((k) => `${k} ${r2(b[k])}`).join(" ")}`);
/** Things that should be the same, [what, a, b, how near]: those further apart than that (NEAR, unless given). */
const offBy = (pairs, near = NEAR) =>
  pairs.filter(([, a, b, close = near]) => a !== undefined && b !== undefined && Math.abs(a - b) > close).map(([what, a, b]) => `${what}: ${r2(a - b)}`);

let app;
let page;
/** The window's pixels in a rect, as the screen has them. */
const capture = (r) => app.evaluate(async ({ BrowserWindow }, r) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(r)).toPNG().toString("base64"), r);
/** Each row of a picture: its pixel most unlike the first, as a share of the most unlike of all (1: the ink's color). */
const rowsOf = (png) =>
  page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const diff = (i) => Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]);
    const rows = Array.from({ length: c.height }, (_, y) => Math.max(...Array.from({ length: c.width }, (_, x) => diff((y * c.width + x) * 4))));
    const most = Math.max(...rows) || 1;
    return rows.map((v) => v / most);
  }, png);
/** Where text's ink starts and ends in a strip, in screen pixels: rows more than half its color. */
async function inkOf(r) {
  const rows = await rowsOf(await capture(r));
  return { top: rows.findIndex((v) => v > 0.5), bottom: rows.findLastIndex((v) => v > 0.5) };
}
/** A 1px border through a box's top edge: crisp when it's whole screen pixels of one color, as many as the screen has to a pixel. */
async function crispTop(b, scale) {
  const rows = await rowsOf(await capture({ x: Math.round(b.cx), y: Math.floor(b.y) - 2, width: 1, height: 6 }));
  const inked = rows.filter((v) => v > 0.05);
  return { crisp: inked.length === scale && inked.every((v) => Math.abs(v - inked[0]) < 0.05), rows: rows.map(r2) };
}

function checkSidebar(theme, rows) {
  const at = (what) => `${theme}: ${what}`;
  const named = (r) => `"${r.name}"`;
  const kinds = new Set(rows.flatMap((r) => [r.activity?.kind, r.dot?.kind, r.caret && "caret", r.counts && "counts", r.action && "action", r.dot && "dot in slot", `depth ${r.depth}`]));
  const want = ["waiting", "replying", "unread", "caret", "counts", "action", "dot in slot", "depth 0", "depth 1", "depth 2"];
  check(want.every((k) => kinds.has(k)), at("the sidebar has every kind of row and indicator"), [...kinds]);
  const centered = offCenter(
    rows.flatMap((r) => [
      [`${named(r)} icon`, r.icon, r.label],
      [`${named(r)} ${r.dot?.kind} in its icon's place`, r.dot?.box, r.label],
      [`${named(r)} caret`, r.caret, r.label],
      [`${named(r)} ${r.activity?.kind}`, r.activity?.box, r.label],
      [`${named(r)} next step`, r.action?.svg, r.label],
      ...r.buttons.map((b) => [`${named(r)} ${b.label}`, b.svg, r.label]),
    ]),
  );
  check(centered.length === 0, at("in every row, icons, dots, the replying spinner, carets and buttons sit on the middle of its name's lowercase letters"), centered);
  const counts = rows.filter((r) => r.counts);
  const countsOff = [
    ...offBy(counts.flatMap((r) => ["added", "removed"].map((k) => [`${named(r)} ${k}'s digits' middle`, r.counts[k].digitMid, r.label.xMid]))),
    ...offBy(counts.flatMap((r) => ["added", "removed"].map((k) => [`${named(r)} ${k}'s baseline`, r.counts[k].baseline, r.label.baseline]))),
  ];
  check(countsOff.length === 0, at("line counts' digits sit on the name's lowercase letters' middle, on its baseline"), countsOff);
  const replying = rows.flatMap((r) => [r.activity, r.dot].filter((a) => a?.kind === "replying").map((a) => a.box));
  check(replying.length > 0 && replying.every((b) => b.w === 12 && b.h === 12), at("the replying spinner's slot is the 12px icon's size"), replying);
  const middles = offBy(rows.flatMap((r) => [[`${named(r)} icon`, r.icon?.cy, r.row.cy], ...r.buttons.map((b) => [`${named(r)} ${b.label}`, b.box.cy, r.row.cy])]), 0.01);
  check(middles.length === 0, at("icons and buttons are in the middle of their row, its background as far over them as under"), middles);
  const pixels = offPixels(
    rows.flatMap((r) => [
      [`${named(r)} row`, r.row],
      [`${named(r)} icon`, r.icon],
      [`${named(r)} ${r.dot?.kind} in its icon's place`, r.dot?.box],
      [`${named(r)} ${r.activity?.kind}`, r.activity?.box, "ywh"],
      [`${named(r)} caret`, r.caret, "ywh"],
      [`${named(r)} next step`, r.action?.box],
      [`${named(r)} next step's icon`, r.action?.svg],
      [`${named(r)} line counts`, r.counts?.box, "yh"],
      ...r.buttons.flatMap((b) => [
        [`${named(r)} ${b.label}`, b.box],
        [`${named(r)} ${b.label}'s icon`, b.svg],
      ]),
    ]),
  );
  check(pixels.length === 0, at("the rows' icons, dots, carets and buttons are on whole pixels"), pixels);
  // A row's end: its next step and its ⋯ the row buttons' size, as far apart as two of a row's buttons, side by side.
  const sizes = rows.flatMap((r) => (r.action ? [`${named(r)} ${r.action.box.w}×${r.action.box.h}`] : [])).filter((s) => !s.endsWith(" 24×24"));
  check(sizes.length === 0, at("a row's next step is as big as its buttons (24px)"), sizes);
  // The feature worktree's row, named for its chat.
  const feature = rows.find((r) => r.name === "Port from env");
  const centers = [feature.action.box.cx, feature.buttons[0].box.cx];
  const buttonsApart = feature.buttons[0].box.w + feature.gap;
  check(centers[1] - centers[0] === buttonsApart, at("a task's next step and ⋯ are as far apart as two of a row's buttons, side by side"), { centers, buttonsApart });
  // Columns: a nested row's icon under its parent's name; names at a depth start together; New chat and Settings in line.
  const tree = rows.filter((r) => r.where === "tree");
  const depth = (d) => tree.filter((r) => r.depth === d && !r.heading);
  // A row's icon, or the slot in its place for what's going on there: at the same left.
  const withIcon = (d) => {
    const r = depth(d).find((r) => r.icon ?? r.slot);
    return r && { ...r, icon: r.icon ?? r.slot };
  };
  const lefts = (list, pick) => [...new Set(list.map(pick).filter((v) => v !== undefined).map(r2))];
  const columns = [
    ...[1, 2].flatMap((d) => [lefts(depth(d), (r) => r.label?.left), lefts(depth(d), (r) => (r.icon ?? r.slot)?.x)]).filter((l) => l.length > 1).map((l) => `not one edge: ${l}`),
    ...offBy([
      ["a chat's icon, under its project's No folder, under No folder's name", withIcon(2).icon.x, withIcon(1).label.left],
      // A project's name over its tasks' icons; past its chats' state (at its very left, in their icons' column), over their names.
      ...tree
        .filter((r) => r.heading)
        .flatMap((r) =>
          r.slot
            ? [
                [`${named(r)}'s ${r.dot?.kind} in its tasks' icons' column`, r.slot.x, withIcon(1).icon.x, 0.01],
                [`${named(r)}'s name, past its ${r.dot?.kind}, in its tasks' names' column`, r.label.left, withIcon(1).label.left],
              ]
            : [[`a task's icon under ${named(r)}'s name`, withIcon(1).icon.x, r.label.left]],
        ),
      ["New chat's icon in the tasks' icons' column", rows.find((r) => r.where === "top").icon.x, withIcon(1).icon.x, 0.01],
      ["New chat's name in the tasks' names' column", rows.find((r) => r.where === "top").label.left, withIcon(1).label.left],
      ["Settings' icon in the tasks' icons' column", rows.find((r) => r.where === "bottom").icon.x, withIcon(1).icon.x, 0.01],
      ["Settings' name in the tasks' names' column", rows.find((r) => r.where === "bottom").label.left, withIcon(1).label.left],
    ]),
  ];
  check(columns.length === 0, at("nested rows' icons sit under their parents' names, and names and icons at a depth line up"), columns);
}

/**
 * The chat's header, and the column's tab bar beside it: buttons of one size (but the +, as tall as the row) on whole pixels,
 * as far from its top as from its border. Over them, the title bar: as tall, on whole pixels, the header right under it.
 */
function checkBars(theme, { title, header, side }, open) {
  const at = (what) => `${theme}: ${what}${open ? ", the column beside the chat open" : ""}`;
  const off = [];
  for (const bar of [header, side].filter(Boolean)) {
    const top = bar.box.y;
    const bottom = bar.box.b - bar.border;
    for (const b of bar.buttons) {
      off.push(...offPixels([[`${b.label}`, b.box, b.look ? "ywh" : "xywh"], [`${b.label}'s icon`, b.svg, b.look ? "ywh" : "xywh"], [`${b.label}'s look`, b.look, "ywh"]]));
      off.push(...offBy([[`${b.label}: room over − under`, b.box.y - top, bottom - b.box.b, 0.01], [`${b.label}'s icon off its middle`, b.svg.cy, b.box.cy, 0.01], [`${b.label}'s icon off its middle across`, b.svg.cx, b.box.cx, 0.01]]));
      // The + after the column's tabs: as tall as the bar, what shows of it a tab's ×'s size, in its middle.
      if (b.look ? b.look.w !== 18 || b.look.h !== 18 || b.box.h !== bottom - top : b.box.w !== 28 || b.box.h !== 28) off.push(`${b.label}: ${b.box.w}×${b.box.h}${b.look ? `, showing ${b.look.w}×${b.look.h}` : ""}`);
    }
  }
  if (side) off.push(...offBy([["column's tab bar's height − header's", side.box.h, header.box.h, 0.01]]));
  check(off.length === 0, at("the header's buttons are one size, on whole pixels, in the middle of its height over its border"), off);
  const over = title
    ? [
        ...offPixels([["title bar", title.box, "yh"]]),
        ...offBy([["title bar's height − header's", title.box.h, header.box.h, 0.01], ["header's top − the title bar's bottom", header.box.y, title.box.b, 0.01]]),
        ...(title.buttons.length ? [`title bar's buttons: ${title.buttons.map((b) => b.label)}`] : []),
      ]
    : ["no title bar"];
  check(over.length === 0, at("over them, the title bar: as tall, on whole pixels, with nothing to click, the header right under it"), over);
}

/** A menu's entries: on whole pixels down, icons on their words' lowercase letters, keys and numbers on their baseline. */
function checkMenu(theme, name, list) {
  const off = [];
  for (const m of list) {
    off.push(...offPixels([["menu", m.box, "xyh"], ...m.items.map((i) => [`"${i.name}"`, i.box, "xyh"]), ...m.items.map((i) => [`"${i.name}" icon`, i.icon])]));
    off.push(...offCenter(m.items.map((i) => [`"${i.name}" icon`, i.icon, i.label])));
    off.push(...offBy(m.items.flatMap((i) => [[`"${i.name}" key`, i.key?.baseline, i.label?.baseline], [`"${i.name}" icon off its middle`, i.icon?.cy, i.box.cy, 0.01]])));
  }
  check(list.length > 0 && off.length === 0, `${theme}: ${name}: entries on whole pixels, icons on their words' lowercase letters, keys on their baseline`, off);
}

/** Tooltips: whole pixels tall and down, their words in their middle; keys on the words' baseline. */
function checkTips(theme, name, list) {
  const off = [];
  for (const t of list) {
    off.push(...offPixels([[`"${t.content}"`, t.box, "yh"]]));
    if (t.lines.length === 1) off.push(...offBy([[`"${t.content}" capitals' middle − its middle`, t.lines[0].capMid, t.box.cy]]));
    off.push(...offBy([[`"${t.content}" keys' baseline`, t.keys?.baseline, t.lines[0]?.baseline]]));
  }
  check(list.length > 0 && off.length === 0, `${theme}: ${name}'s tooltip: whole pixels, its words in its middle`, off);
}

/** The new chat page's other agents' chats: logos on their words' lowercase letters, in line with the input box's text and pills. */
function checkNewChat(theme, nc) {
  const off = nc
    ? [
        ...offCenter(nc.items.map((i) => [`"${i.label.text}" logo`, i.icon, i.label])),
        ...offPixels(nc.items.flatMap((i) => [[`"${i.label.text}"`, i.box, "xyh"], [`"${i.label.text}" logo`, i.icon, "yh"]])),
        ...offBy([
          ["heading's left − logos'", nc.head.left, nc.items[0].icon.x],
          ["logos' left − the input box's text's", nc.items[0].icon.x, nc.textLeft],
          ["logos' left − the pills' icons'", nc.items[0].icon.x, nc.pillIcon.x],
        ]),
      ]
    : ["no chats to go on with"];
  check(off.length === 0, `${theme}: the new chat's other agents' chats line up with its input box's text, logos on their words`, off);
}

/**
 * Settings, a page: on whole pixels; its column the sidebar's width and edge, Back where New chat is, its arrow on its word's
 * middle and in line with the sections' names; icons on their words.
 */
function checkSettings(theme, page, s) {
  const off = [
    ...offPixels([["page", s.box], ["Back", s.pageBack.box, "xyh"], ["Back's arrow", s.pageBack.icon], ...s.nav.map((i) => [`"${i.label.text}"`, i.box, "xyh"]), ...s.nav.map((i) => [`"${i.label.text}" icon`, i.icon])]),
    ...offCenter([["Back's arrow", s.pageBack.icon, s.pageBack.label], ...s.nav.map((i) => [`"${i.label.text}" icon`, i.icon, i.label])]),
    ...offBy([
      ["Back's top − New chat's", s.pageBack.box.y, s.newChat.y],
      ["Back's arrow's left − the sections' names'", s.pageBack.icon.x, s.nav[0].label.left],
      ["the column's width − the sidebar's and its edge", s.column.w, s.sidebar.w + 1],
    ]),
    ...offCenter(s.closed.flatMap((c) => c.svgs.map((svg, i) => [`"${c.label.text}" button ${i}`, svg, c.label]))),
  ];
  if (s.folder) {
    off.push(...offCenter(s.folder.icons.map((icon, i) => [`folder icon ${i}`, icon, s.folder.name])));
    off.push(...offBy([["folder's name's baseline − its label's", s.folder.name.baseline, s.folder.label.baseline]]));
  }
  for (const v of s.envVars) off.push(...offCenter(v.icons.map((icon, i) => [`"${v.name.text}" icon ${i}`, icon, v.name])), ...offPixels([[`"${v.name.text}"`, v.box, "xyh"]]));
  if (s.back) off.push(...offCenter([["back", s.back.svg, s.back.title]]), ...offBy([["back icon's left − the page's names'", s.back.svg.x, s.back.column]]));
  for (const m of s.methods) off.push(...offCenter([[`"${m.label.text}" radio`, m.radio, m.label]]), ...offPixels([[`"${m.label.text}" radio`, m.radio, "yh"]]));
  check(off.length === 0, `${theme}: Settings (${page}) on whole pixels, Back where New chat is, its icons, radios and arrows on their words' lowercase letters`, off);
}

(async () => {
  app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA, DISPATCH_MODELS_PATH: path.join(WORK, "api.json") },
  });
  page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector(".sidebar");
  // The app's own light or dark, not Playwright's.
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // The page read its settings before the key was saved: again, with it.
  await page.reload();
  await page.waitForSelector(".sidebar");
  await page.evaluate(install);
  const scale = await page.evaluate(() => devicePixelRatio);
  const until = async (fn, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const got = await fn().catch(() => null);
      if (got) return got;
    }
    return fn();
  };
  const row = (title) => page.locator(`.tree .row[data-title="${title}"]`);
  const projectRow = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("demo")') });
  const featureRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("Port from env")') });
  // The task's agents (its other chat, its branches' first chats), oldest first, have no rows: each is a tab over its chat.
  const AGENT_TABS = { [T.tests.title]: "Agent 1", [T.api.title]: "Agent 2" };
  const show = async (t) => {
    const tab = AGENT_TABS[t.title];
    const title = tab ? T.plan.title : t.title;
    await row(title).locator(".row-main").click();
    await page.locator(`.tree .row.selected[data-title="${title}"]`).waitFor();
    if (tab) await page.locator(".main-header .main-tab", { hasText: tab }).click();
    await page.locator(".main-header .main-tab-item.selected", { hasText: tab ?? "Spec Manager" }).waitFor();
  };
  /** The tooltips shown on hovering it: away and back again, a few times, as one doesn't always open at once. */
  /** `locator`'s tooltip, hovered; `within`, hovered first, for a button that shows only while its row is. */
  const tip = async (locator, within) => {
    for (let i = 0; i < 4; i++) {
      await page.mouse.move(700, 600);
      await sleep(400);
      if (within) await within.hover({ force: true });
      await locator.hover({ force: true });
      if (await page.locator(".tooltip").first().waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
    }
    await sleep(200);
    return page.evaluate(tooltips);
  };
  const menu = async (open, closed = ".menu") => {
    await open();
    await page.locator(".menu .menu-item").first().waitFor();
    await sleep(200);
    const got = await page.evaluate(menus);
    await page.keyboard.press("Escape");
    await page.locator(closed).waitFor({ state: "detached" });
    return got;
  };
  await until(async () => (await page.locator(".tree .pr-action").count()) >= 1 && (await page.locator(".line-counts").count()) >= 2, 20000);
  // Two replies in progress, long enough to last the checks: a task's other chat's and a branch's agent's (whose wait it ends),
  // both its agents, so both on its row: its spinner.
  for (const t of [T.tests, T.api]) {
    await show(t);
    await page.fill(".thread-composer textarea", "lorem ".repeat(6000));
    await page.press(".thread-composer textarea", "Enter");
    await page.waitForSelector('button[aria-label="Stop"]');
  }
  // The task's own chat is shown: its Past chats are in the header.
  await show(T.plan);
  await until(async () => (await row(T.plan.title).locator(".activity.replying").count()) === 1);
  await page.locator('.main-header button[aria-label="Past chats"]').waitFor();

  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => window.api.setTheme(t), theme);
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
    await sleep(300);
    await page.mouse.move(700, 600);

    // ---- the sidebar
    checkSidebar(theme, await page.evaluate(sidebarRows));

    // ---- the header, with the column beside the chat open and closed
    for (let i = 0; i < 2; i++) {
      checkBars(theme, await page.evaluate(bars), (await page.locator(".side-tabs").count()) > 0);
      await page.locator('button[aria-label="Side panel"]').click();
      await sleep(400);
    }

    // ---- tooltips: a row's button, a waiting dot's list, a toggle's keys
    checkTips(theme, "a project's caret", await tip(projectRow.locator(".row-caret"), projectRow));
    checkTips(theme, "a waiting dot", await tip(row(T.loose.title).locator(".activity")));
    checkTips(theme, "the side panel toggle", await tip(page.locator('button[aria-label="Side panel"]')));
    await page.mouse.move(700, 600);

    // ---- menus: Past chats, a task's right-click menu, a project's ⋯
    checkMenu(theme, "Past chats", await menu(() => page.locator('.main-header button[aria-label="Past chats"]').click()));
    checkMenu(theme, "a task's right-click menu", await menu(() => featureRow.locator(".row-main").click({ button: "right" })));
    checkMenu(
      theme,
      "a project's ⋯ menu",
      await menu(async () => {
        // Playwright never finds the row still enough to hover here: hovered anyway, its ⋯ shows.
        await projectRow.hover({ force: true });
        await projectRow.locator('button[aria-label="More"]').click({ force: true });
      }),
    );
    await page.mouse.move(700, 600);

    // ---- renaming in place: a task's name, a project's; the text where the name was
    for (const [name, target] of [
      ["a task", row(T.plan.title)],
      ["a project", projectRow],
    ]) {
      const before = await target.evaluate((r) => ({ left: window.__align.text(r.querySelector(".label")).left, row: window.__align.box(r) }));
      const strip = { x: Math.round(before.left) + 1, y: Math.round(before.row.y) + 3, width: 14, height: 22 };
      const inkBefore = await inkOf(strip);
      await target.locator(".row-main").click({ button: "right" });
      await page.locator(".menu .menu-item").first().waitFor();
      await page.keyboard.press("r");
      const input = page.locator(".tree .row-input");
      await input.waitFor();
      await sleep(300);
      // Its text is selected as it opens: unselected, only the letters are ink.
      await page.keyboard.press("End");
      await sleep(100);
      const textLeft = await input.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).borderLeftWidth) + parseFloat(getComputedStyle(el).paddingLeft));
      const inkDuring = await inkOf(strip);
      // On the same screen pixels.
      const off = offBy([
        ["left", textLeft, before.left],
        ["ink's top", inkDuring.top, inkBefore.top, 0],
        ["ink's bottom", inkDuring.bottom, inkBefore.bottom, 0],
      ]);
      check(inkBefore.top >= 0 && off.length === 0, `${theme}: renaming ${name}, its name stays where it was`, { off, inkBefore, inkDuring });
      await page.keyboard.press("Escape");
      await input.waitFor({ state: "detached" });
    }

    // ---- the new chat page in the task (New chat opens the project's Kanban; the task's worktree, picked in its box): other
    // agents' chats to go on with
    await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
    await page.locator(".kanban .new-chat").waitFor({ timeout: 5000 });
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: "task", exact: true }).click();
    await page.locator(".new-chat-agent").first().waitFor({ timeout: 15000 });
    await sleep(200);
    checkNewChat(theme, await page.evaluate(newChat));
    await show(T.plan);

    // ---- a confirmation: deleting a worktree, on whole pixels, its buttons' borders crisp
    await row(T.fresh.title).locator(".row-main").click({ button: "right" });
    await page.locator(".menu .menu-item").first().waitFor();
    await page.keyboard.press("d");
    await page.locator(".alert").waitFor();
    await sleep(300);
    const { alert: confirm } = await page.evaluate(dialogs);
    const border = await crispTop(confirm.buttons[0], scale);
    check(offPixels([["dialog", confirm.box], ...confirm.buttons.map((b, i) => [`button ${i}`, b, "yh"])]).length === 0 && border.crisp, `${theme}: a confirmation is on whole pixels, its buttons' borders crisp`, { box: confirm.box, border });
    await page.keyboard.press("Escape");
    await page.locator(".alert").waitFor({ state: "detached" });

    // ---- Settings: Providers and connecting one, closed chats, a project's
    await page.locator(".sidebar-bottom .row-main").click();
    await page.locator(".page.settings").waitFor();
    // It opens where it was left: Providers first.
    await page.locator(".settings-nav-item", { hasText: "Providers" }).click();
    await sleep(300);
    checkSettings(theme, "providers", (await page.evaluate(dialogs)).settings);
    await page.locator(".connect-another").click();
    await page.locator(".connect-list .menu-item", { hasText: "Amazon Bedrock" }).click();
    await page.locator(".connect-method").first().waitFor();
    await sleep(200);
    checkSettings(theme, "signing in to a provider", (await page.evaluate(dialogs)).settings);
    await page.locator('.connect-head button[aria-label="Back to providers"]').click();
    await page.locator(".connect-buttons .button", { hasText: "Cancel" }).click();
    await page.locator(".settings-nav-item", { hasText: "Closed chats" }).click();
    await page.locator(".settings-page:not([data-state=inactive]) .archived li").first().waitFor();
    checkSettings(theme, "closed chats", (await page.evaluate(dialogs)).settings);
    await page.locator(".settings-nav-item", { hasText: "demo" }).click();
    await page.locator(".settings-page:not([data-state=inactive]) .env-vars li").first().waitFor();
    checkSettings(theme, "a project's", (await page.evaluate(dialogs)).settings);
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  }

  // ---- at an odd window size, dialogs are still on whole pixels, their edges crisp
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1401, 901));
  await sleep(500);
  await row(T.fresh.title).locator(".row-main").click({ button: "right" });
  await page.locator(".menu .menu-item").first().waitFor();
  await page.keyboard.press("d");
  await page.locator(".alert").waitFor();
  await sleep(300);
  const { alert: odd } = await page.evaluate(dialogs);
  const oddBorder = await crispTop(odd.buttons[0], scale);
  check(offPixels([["dialog", odd.box]]).length === 0 && oddBorder.crisp, "a confirmation in a window of odd size is on whole pixels, its buttons' borders crisp", { box: odd.box, oddBorder });
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached" });
  await page.locator(".sidebar-bottom .row-main").click();
  await page.locator(".page.settings").waitFor();
  await sleep(300);
  const { settings: oddSettings } = await page.evaluate(dialogs);
  check(offPixels([["page", oddSettings.box]]).length === 0, "so is Settings", oddSettings.box);
  await page.keyboard.press("Escape");

  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch(async (err) => {
  console.error(err);
  await app?.close().catch(() => {});
  process.exit(1);
});
