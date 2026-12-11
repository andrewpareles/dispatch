// Chat mode's spec file (docs/design.md, A task): a task started in Chat mode works from a Markdown file, specs/<chat>/spec.md
// in the app's folder, that its first message starts; at the top of the chat, the only thing there (no system prompt), a
// block set off by a thick rule at its left shows it, written in where it is. What's typed to the agent later
// is added to it under Follow-ups; a save of it (in the user's editor, or in the note) tells the agent the lines that
// changed, as a message of the user's, which the agent replies to. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/spec-file.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "spec-file");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));

const threads = () =>
  fs.existsSync(path.join(DATA, "threads"))
    ? fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")))
    : [];

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1300, 820));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // New tasks start in Chat mode.
  await page.evaluate(() => window.api.setChatMode("legacy"));
  await page.reload();
  await page.waitForSelector(".sidebar");

  // ---- a task started in Chat mode: its spec file, its first message
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.fill(".kanban .composer textarea", "Write the notes");
  await page.press(".kanban .composer textarea", "Enter");
  const chat = await until(() => threads().find((t) => t.title === "Write the notes"));
  const file = path.join(DATA, "specs", chat?.id ?? "-", "spec.md");
  await until(() => fs.existsSync(file));
  check(chat?.mode === "legacy" && fs.existsSync(file) && fs.readFileSync(file, "utf8") === "Write the notes\n", "a task started in Chat mode has a spec file, its first message", fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
  const note = page.locator(".messages:not([hidden]) .spec-note");
  await note.waitFor({ timeout: 10000 });
  await until(async () => (await note.inputValue()) === "Write the notes", 5000);
  const look = await note.evaluate((el) => ({
    says: el.value,
    rule: getComputedStyle(el).borderLeftWidth,
    background: getComputedStyle(el).backgroundColor,
    label: el.parentElement.querySelector(".spec-note-name, .spec-note-head") !== null,
    first: el === el.parentElement.firstElementChild,
    rows: document.querySelectorAll(".messages:not([hidden]) :is(.system-prompt-card, .instructions)").length,
  }));
  check(
    look.says === "Write the notes" && look.rule === "3px" && look.background === "rgba(0, 0, 0, 0)" && !look.label && look.first && look.rows === 0,
    "at the top of its chat, alone (no system prompt): what the spec says, set off by a thick rule at its left, no label or Open",
    look,
  );
  await until(() => threads().find((t) => t.id === chat.id)?.messages.some((m) => m.role === "assistant"), 15000);
  const bubble = await page.locator(".messages:not([hidden]) .message").first().innerText();
  check(bubble === "Write the notes", "its first message shows as typed, no number before it", bubble);

  // ---- a message typed to the agent goes into the spec too, under Follow-ups
  await page.fill(".thread-composer textarea", "Add a title too");
  await page.press(".thread-composer textarea", "Enter");
  await until(() => fs.readFileSync(file, "utf8").includes("Add a title too"));
  const followed = fs.readFileSync(file, "utf8");
  check(/## Follow-ups\n\nAdd a title too\n$/.test(followed), "a message typed to the agent is added to the spec, under Follow-ups", followed);
  await until(() => threads().find((t) => t.id === chat.id)?.messages.filter((m) => m.role === "assistant").length >= 2, 15000);

  // ---- the spec saved (as an editor would): the agent's told the lines that changed, and replies
  const replies = () => threads().find((t) => t.id === chat.id)?.messages.filter((m) => m.role === "assistant").length ?? 0;
  const repliesBefore = replies();
  fs.writeFileSync(file, `${fs.readFileSync(file, "utf8")}\nUse Markdown headings.\n`);
  const told = await until(() => threads().find((t) => t.id === chat.id)?.messages.find((m) => m.role === "user" && m.text.includes("I changed the spec")), 10000);
  check(!!told && told.text.endsWith("I changed the spec:\n\n+ Use Markdown headings."), "saved, the agent's told the lines that changed, as a message of the user's", told?.text);
  const answered = await until(() => replies() > repliesBefore, 15000);
  check(!!answered, "and replies to it");
  const shown = await until(async () => (await note.inputValue()).endsWith("Use Markdown headings."), 5000);
  check(!!shown, "the note shows what the file says now: the follow-up and the line saved");

  // ---- written in the note: saved once it's left, the agent told the same way, and replying
  const repliesThen = replies();
  const box = note;
  await box.click();
  await box.press("End");
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type("\nKeep it short.");
  await page.keyboard.press("Escape");
  const saved = await until(() => fs.readFileSync(file, "utf8").endsWith("Use Markdown headings.\nKeep it short.\n"), 5000);
  check(!!saved, "Escape leaves the note, saved to the file", fs.readFileSync(file, "utf8").slice(-60));
  const toldAgain = await until(() => threads().find((t) => t.id === chat.id)?.messages.find((m) => m.role === "user" && m.text.includes("+ Keep it short.")), 10000);
  check(!!toldAgain && toldAgain.text.endsWith("I changed the spec:\n\n+ Keep it short."), "and the agent's told the line written there, once", toldAgain?.text);
  check(!!(await until(() => replies() > repliesThen, 15000)), "and replies to it");
  await page.waitForTimeout(1500);
  const toldCount = threads().find((t) => t.id === chat.id)?.messages.filter((m) => m.role === "user" && m.text.includes("+ Keep it short.")).length;
  check(toldCount === 1, "told once, not again when the file's watch sees the save", toldCount);

  // ---- Spec mode: no spec note
  await page.locator(".main-tab", { hasText: "Swarm manager" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Spec mode" }).click();
  await until(async () => (await page.locator('.main-header .main-tab[data-view="spec"]').count()) === 1);
  check((await page.locator(".messages:not([hidden]) :is(.spec-note, .system-prompt-card, .instructions)").count()) === 0, "in Spec mode, the chat shows its spec's items: no spec note, no system prompt");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
