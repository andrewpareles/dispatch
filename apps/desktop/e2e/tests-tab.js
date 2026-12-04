// The Tests tab, driven through the mock model (--mock-ai) in the built app, hidden: over the chat,
// its tabs side by side at the left: Chat (with an × that hides it) and Spec, the chat mode, then Tests, always there, each chat's own;
// on Tests, the chat's worktree's test suites, as its .void/tests.json caches them, a line each with
// how it went (.void/test-state.json, which git leaves out, as it does tests.json), cleared at first;
// with none cached, a button, as Refresh looks, that has the agent find them and shows the chat,
// and with none found, that, and the button to look again; the agent's
// test_suites recording them and test_status marking each passed, failed with what failed, or
// cleared, and what each refuses; what the agent's told; a suite's files, once its line's clicked;
// the input sending as it does in a chat, in spec mode too; nothing else of the agent's replies;
// and before there's a chat, on the new chat's page, the tests of the worktree it's in as cached, or
// of the folder a new worktree's made from, each cleared, as the new one has them (not their states).
// Usage: node e2e/tests-tab.js [shots-prefix]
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
const WORK = path.join(TMP, "tests-tab");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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

// ---- a scratch repo with a worktree that has tests, a chat in it, commands run without asking
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const [file, text] of [["README.md", "# Demo\n"], ["test/math.test.js", "// adds\n"], ["test/strings.test.js", "// trims\n"], ["e2e/app.js", "// opens\n"]]) {
  fs.mkdirSync(path.dirname(path.join(MAIN, file)), { recursive: true });
  fs.writeFileSync(path.join(MAIN, file), text);
}
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Its chats show as conversations (Chat), not specs, until it picks Spec.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Tests", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
// Another chat in the worktree, a row under it.
const OTHER = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${OTHER}.json`),
  JSON.stringify({ id: OTHER, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Other", createdAt: at + 1, updatedAt: at + 1, readAt: at + 1, messages: [] }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8"));
const SUITES = path.join(REPO, ".void", "tests.json");
const STATES = path.join(REPO, ".void", "test-state.json");
const read = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
const tools = (...calls) => calls.map(([name, input]) => tool(name, input)).join("\n");
const mark = (suite, status, message) => ["test_status", { suite, status, ...(message && { message }) }];
const suites = (...list) => ["test_suites", { suites: list.map(([name, description, ...files]) => ({ name, description, files })) }];
/** How the last reply's calls of a tool went: "output-available", or "output-error" with the error. */
const threads = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
// Sent as a chat's messages are: a question.
const FIND = "Find this worktree's tests, and record them with test_suites (none, if it has none).";
/** The message Find tests sends: those words, numbered as every message is. */
const isFind = (text) => typeof text === "string" && /^\[\d+\] /.test(text) && text.replace(/^\[\d+\] /, "") === FIND;
const calls = (name) => (saved().messages.at(-1)?.parts ?? []).filter((p) => p.type === `tool-${name}`).map((p) => (p.state === "output-error" ? `error: ${p.errorText}` : p.state));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  await page.waitForSelector(".sidebar");
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await page.locator(".thread-composer textarea").waitFor();

  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** Sends a message, and waits for its reply to end. */
  const send = async (text) => {
    const before = saved().messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(() => saved().messages.length > before, 5000);
    await until(replying, 3000);
    await until(async () => !(await replying()), 20000);
    await until(() => saved().messages.at(-1)?.role === "assistant", 5000);
  };
  /** The suites as shown: each one's name, what it tests, and how it went, by the word at its right ("-": not run). */
  const shown = () =>
    page
      .locator(".tests .test-suite")
      .evaluateAll((els) => els.map((el) => `${el.querySelector(".test-name").textContent} (${el.querySelector(".test-description").textContent}): ${{ passed: "Passed", failed: "Failed" }[el.querySelector(".test-state").textContent] ?? "-"}`));
  const suite = (name) => page.locator(".tests .test-suite", { has: page.locator(`.test-name:text-is("${name}")`) });
  const settle = (want) => until(async () => same(await shown(), want) && want, 5000);

  // ---- over the chat, its tabs, side by side at its left, as far in as the column's are: Chat (with an × to hide it), Spec and Tests
  const toggle = page.locator(".main-header .main-tab-list");
  const tab = (name) => page.locator(".main-header .main-tab", { hasText: name });
  const header = () =>
    page.evaluate(() => {
      const tabs = [...document.querySelectorAll(".main-header .main-tab")];
      const left = (el) => el.getBoundingClientRect().left;
      return {
        tabs: tabs.map((t) => `${t.textContent}${t.dataset.state === "active" ? "*" : ""}`),
        closes: document.querySelectorAll(".main-header .main-tabs button[aria-label^='Close']").length,
        // Each starts where the one before it ends.
        inRow: [...document.querySelectorAll(".main-header .main-tab-item")].every((el, i, all) => i === 0 || Math.abs(el.getBoundingClientRect().left - all[i - 1].getBoundingClientRect().right) < 0.5),
        // Their words as far in from the chat's left as the column's first tab's are from its left.
        inset: Math.round((left(tabs[0].querySelector(".label")) - left(document.querySelector(".main-pane"))) * 2) / 2,
        sideInset: Math.round((left(document.querySelector(".side-tabs .side-tab .label")) - left(document.querySelector(".side-tabs"))) * 2) / 2,
        firstAtLeft: document.querySelector(".main-header").firstElementChild?.classList.contains("main-tabs"),
      };
    });
  const atFirst = await header();
  check(
    same(atFirst.tabs, ["Chat*", "Spec", "Tests"]) && atFirst.closes === 1 && atFirst.inRow && atFirst.inset === atFirst.sideInset && atFirst.firstAtLeft,
    "over the chat, its tabs, side by side at its header's left: Chat (shown, with an × to hide it), Spec and Tests, their words as far in as the column's tabs'",
    atFirst,
  );
  await tab("Tests").click();
  // Find tests alone, with none cached; Refresh tests at the right of how they went, with some.
  const find = page.locator(".tests-view :is(.tests-find, .tests-summary) .button");
  const noneFound = page.locator(".tests-view .tests-find .empty");
  await find.waitFor({ timeout: 5000 }).catch(() => {});
  const empty = {
    header: await header(),
    placeholder: await page.locator(".thread-composer textarea").getAttribute("placeholder"),
    button: await find.evaluate((el) => ({ text: el.textContent, icon: !!el.querySelector("svg.lucide-refresh-cw"), button: el.classList.contains("button") })).catch(() => null),
  };
  // Where it is: how far in from the right of the chat's column, as Refresh tests is with some.
  const fromRight = (el) => Math.round(el.closest(".messages-inner").getBoundingClientRect().right - el.getBoundingClientRect().right);
  const findAt = await find.evaluate(fromRight).catch(() => null);
  check(
    same(empty.header.tabs, ["Chat", "Spec", "Tests*"]) && settingsFile().mode === "legacy" && empty.placeholder === "Ask about the tests" && same(empty.button, { text: "Find tests", icon: true, button: true }) && (await noneFound.count()) === 0,
    "Tests shows the worktree's tests; with nothing cached in .void yet, a Find tests button, as Refresh looks",
    { ...empty, settings: settingsFile() },
  );
  await shot("empty");
  await find.click();
  await until(() => saved().messages.some((m) => m.role === "user" && isFind(m.text)), 5000);
  // Its reply started, then ended: sent, it's only asked for, which a moment can come before.
  await until(replying, 3000);
  await until(async () => !(await replying()), 20000);
  await until(() => saved().messages.at(-1)?.role === "assistant", 5000);
  const afterFind = { tabs: (await header()).tabs, shown: await page.locator(".messages .message", { hasText: FIND }).count() };
  check(
    saved().messages[0]?.text === `[1] ${FIND}` && same(afterFind.tabs, ["Chat*", "Spec", "Tests"]) && afterFind.shown === 1,
    "the button sends the agent a message to find the tests and record them, and shows the chat, where it's seen going out",
    { sent: saved().messages.map((m) => m.text.slice(0, 50)), ...afterFind },
  );
  await tab("Tests").click();
  check((await find.count()) === 1, "with none recorded yet, Tests still has the button", await find.count());

  // ---- what the agent's told, with nothing cached yet
  await send("/system");
  let system = saved().messages.at(-1).text;
  check(
    ["The user sees this worktree's test suites in a Tests tab beside the chat", "- test_suites(suites)", "- test_status(suite, passed | failed | cleared, message)", "Nothing's cached yet: when you run tests, find them, and record them with test_suites first (none, if there are none)."].every((line) => system.includes(line)) && !system.includes("item_status"),
    "the agent's told the user sees the suites in the Tests tab, its two tools to keep it up to date with, and to find the tests first when it runs them",
    system.slice(-900),
  );

  // ---- at the top of the chat, as a conversation: a System prompt line, which opens to the system prompt exactly as the model got it
  await tab("Chat").click();
  const promptLine = page.locator(".messages:not([hidden]) > .messages-inner > .system-prompt-card");
  // Whether it first showed empty, to be filled after (as it once did, and jumped).
  await page.evaluate(() => {
    window.__openedEmpty = null;
    const seen = new MutationObserver(() => {
      const body = document.querySelector(".messages:not([hidden]) .system-prompt-body");
      if (body && window.__openedEmpty === null) window.__openedEmpty = !body.querySelector(".system-prompt")?.textContent;
    });
    seen.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.__stopSeeing = () => seen.disconnect();
  });
  await promptLine.locator(".system-prompt-head").click();
  const promptText = page.locator(".messages:not([hidden]) .messages-inner .system-prompt");
  await until(async () => (await promptText.innerText().catch(() => "")).length > 0, 5000);
  const openedEmpty = await page.evaluate(() => (window.__stopSeeing(), window.__openedEmpty));
  check(openedEmpty === false, "it opens with the prompt already in it, at its whole height, not empty and then full", openedEmpty);
  const shownPrompt = await promptText.innerText();
  const topOfChat = await page.locator(".messages:not([hidden]) > .messages-inner > *").first().evaluate((el) => el.textContent.slice(0, 13));
  check(
    shownPrompt === system && topOfChat === "System prompt",
    "at the top of the chat as a conversation, a System prompt line opens to the system prompt exactly as the model got it",
    { topOfChat, same: shownPrompt === system, shown: shownPrompt.slice(-200) },
  );
  await promptLine.locator(".system-prompt-head").click();
  await tab("Tests").click();

  // ---- none found: recorded as such, and Tests says so, with the button to look again; the agent's told
  await send(tools(["test_suites", { suites: [] }]));
  await noneFound.waitFor({ timeout: 5000 }).catch(() => {});
  const nothing = { said: await noneFound.innerText().catch(() => null), button: await find.innerText().catch(() => null), cached: read(SUITES), result: saved().messages.at(-1).parts?.find((p) => p.type === "tool-test_suites")?.output };
  await send("/system");
  check(
    nothing.said === "No tests found" && nothing.button === "Find tests" && same(nothing.cached, {}) && nothing.result === "Recorded that it has no tests." && saved().messages.at(-1).text.includes("None are cached: the worktree had no tests when they were last looked for."),
    "none found, test_suites records that: Tests says No tests found, with the button to look again, and the agent's told none are cached",
    nothing,
  );
  await shot("none");

  // ---- test_suites caches which tests there are in .void/tests.json; each starts out cleared
  await send(tools(suites(["math", "Adding and multiplying", "test/math.test.js"], ["strings", "Trimming and padding", "test/strings.test.js"], ["app", "The app opens", "e2e/app.js"])));
  await settle(["math (Adding and multiplying): -", "strings (Trimming and padding): -", "app (The app opens): -"]);
  check(
    same(read(SUITES), {
      math: { description: "Adding and multiplying", files: ["test/math.test.js"] },
      strings: { description: "Trimming and padding", files: ["test/strings.test.js"] },
      app: { description: "The app opens", files: ["e2e/app.js"] },
    }) && same(read(STATES), {}),
    ".void/tests.json has each suite by its name, with its very small description and its files; .void/test-state.json has none marked",
    { suites: read(SUITES), states: read(STATES) },
  );
  const changes = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: REPO, encoding: "utf8" });
  check(changes === "" && fs.existsSync(path.join(REPO, ".void", ".gitignore")), "git leaves .void's files out of the worktree's changes", changes);
  check(same(await shown(), ["math (Adding and multiplying): -", "strings (Trimming and padding): -", "app (The app opens): -"]), "the chat shows them in that order, a line each, all cleared", await shown());
  check((await find.innerText()) === "Refresh tests", "under them, always, a button to have the agent find them again: Refresh tests", await find.innerText());

  // ---- what test_suites refuses: a file that isn't there, a name twice
  await send(tools(suites(["math", "Adding", "test/nope.test.js"]), suites(["a", "A", "README.md"], ["a", "Also A", "README.md"]), suites(["out", "Outside", "../demo-repo/README.md"])));
  check(
    same(calls("test_suites"), ["error: There's no file test/nope.test.js in the worktree.", "error: Each suite needs a name of its own.", "error: There's no file ../demo-repo/README.md in the worktree."]) &&
      Object.keys(read(SUITES)).length === 3,
    "test_suites refuses a file that isn't in the worktree, and a name twice, and caches nothing then",
    calls("test_suites"),
  );

  // ---- test_status marks a suite as it runs: passed, failed with what failed under it
  await send(tools(mark("math", "passed"), mark("strings", "failed", "trim() kept the spaces")));
  await settle(["math (Adding and multiplying): Passed", "strings (Trimming and padding): Failed", "app (The app opens): -"]);
  const failure = await suite("strings").locator(".test-failure").innerText().catch(() => null);
  const colors = await page.evaluate(() => {
    const color = (s) => getComputedStyle(document.querySelector(s)).color;
    return { passed: color('.test-suite[data-state="passed"] .test-state'), failed: color('.test-suite[data-state="failed"] .test-state'), message: color(".test-failure") };
  });
  check(
    same(await shown(), ["math (Adding and multiplying): Passed", "strings (Trimming and padding): Failed", "app (The app opens): -"]) && failure === "trim() kept the spaces" && colors.passed !== colors.failed && colors.message === colors.failed,
    "how each went, as a word at its line's right, in its color: passed, failed with what failed under it, the rest not run",
    { shown: await shown(), failure, colors },
  );
  // Over them, as a test run reports: how many passed, failed and haven't run, a bar of each's share, and Refresh tests at the right.
  const summary = await page.evaluate(() => {
    const view = document.querySelector(".tests-view");
    const top = (s) => view.querySelector(s).getBoundingClientRect().top;
    return {
      counts: [...view.querySelectorAll(".tests-summary .tests-count")].map((c) => c.textContent),
      bar: [...view.querySelectorAll(".tests-bar > span")].map((b) => `${b.dataset.state} ${b.style.flexGrow}`),
      refresh: view.querySelector(".tests-summary .button")?.textContent,
      refreshAt: Math.round(view.closest(".messages-inner").getBoundingClientRect().right - view.querySelector(".tests-summary .button").getBoundingClientRect().right),
      order: top(".tests-summary") < top(".tests-bar") && top(".tests-bar") < top(".tests"),
      mono: getComputedStyle(view.querySelector(".test-name")).fontFamily.includes("monospace"),
    };
  });
  const { refreshAt, ...shownSummary } = summary;
  check(
    same(shownSummary, { counts: ["1 passed", "1 failed", "1 not run"], bar: ["passed 1", "failed 1", "cleared 1"], refresh: "Refresh tests", order: true, mono: true }),
    "over the suites: 1 passed, 1 failed, 1 not run, a bar of each's share, and Refresh tests at the right; the suites' names as code",
    summary,
  );
  check(findAt !== null && findAt === refreshAt && refreshAt <= 8, "Find tests, with none cached, was at the right too, where Refresh tests is", { findAt, refreshAt });
  check(same(read(STATES), { math: { state: "passed" }, strings: { state: "failed", message: "trim() kept the spaces" } }), ".void/test-state.json has each one marked, in the suites' order", read(STATES));
  await shot("marked");

  // ---- what test_status refuses: a suite there isn't, failed with nothing said
  await send(tools(mark("nope", "passed"), mark("app", "failed")));
  check(
    same(calls("test_status"), ["error: There's no suite nope. The suites are math, strings, app.", "error: Say briefly what failed, in its message."]) && !("app" in read(STATES)),
    "test_status refuses a suite there isn't, and failed without saying what failed",
    calls("test_status"),
  );

  // ---- cleared: marked no more
  await send(tools(mark("math", "cleared"), mark("app", "passed")));
  await settle(["math (Adding and multiplying): -", "strings (Trimming and padding): Failed", "app (The app opens): Passed"]);
  check(same(read(STATES), { strings: { state: "failed", message: "trim() kept the spaces" }, app: { state: "passed" } }) && (await suite("math").locator(".test-failure").count()) === 0, "clearing one leaves it unmarked", read(STATES));

  // ---- the agent's told the suites as they are
  await send("/system");
  system = saved().messages.at(-1).text;
  check(
    ["The suites cached now:", "- math: Adding and multiplying (test/math.test.js), cleared", "- strings: Trimming and padding (test/strings.test.js), failed: trim() kept the spaces", "- app: The app opens (e2e/app.js), passed"].every((line) => system.includes(line)),
    "the agent's told each suite cached, with what it tests, its files and how it went",
    system.slice(-500),
  );

  // ---- recorded again: suites still there keep how they went; new ones start cleared; ones gone, gone
  await send(tools(suites(["strings", "Trimming", "test/strings.test.js"], ["math", "Adding", "test/math.test.js"], ["readme", "The readme", "README.md"])));
  await settle(["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): -"]);
  check(
    same(await shown(), ["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): -"]) && same(read(STATES), { strings: { state: "failed", message: "trim() kept the spaces" } }),
    "recorded again, a suite still there keeps how it went, a new one starts cleared, and one gone goes with how it went",
    { shown: await shown(), states: read(STATES) },
  );

  // ---- a suite's line, clicked, opens its files; again, closes them. Gray where it's clicked.
  const line = suite("strings").locator(".test-line");
  const gray = () => line.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.mouse.move(0, 0);
  const plain = await gray();
  await suite("strings").locator(".test-failure").hover();
  const overFailure = await gray();
  await line.hover();
  const overLine = await gray();
  await line.click();
  const files = await suite("strings").locator(".test-files").innerText().catch(() => null);
  await shot("files");
  // Each a link, as a file a reply mentions is: clicked, it opens beside the chat.
  await suite("strings").locator(".test-files .file-link", { hasText: "test/strings.test.js" }).click();
  const opened = await page.locator('.file-tab.selected[title="test/strings.test.js"]').waitFor({ timeout: 10000 }).then(() => true, () => false);
  check(opened && (await page.locator('.side-tabs .side-tab-main[data-state="active"]').innerText()) === "Files", "a suite's file is a link: clicked, it opens in the Files tab beside the chat");
  await line.click();
  check(
    files === "test/strings.test.js" && (await suite("strings").locator(".test-files").count()) === 0 && overFailure === plain && overLine !== plain,
    "a suite's line turns gray while it's hovered, not what's under it; clicked, it opens its files, and again closes them",
    { files, plain, overFailure, overLine },
  );

  // ---- Refresh tests, with some cached: the agent's asked to find them again, and the chat shows, where it's seen going out
  const sentBefore = saved().messages.filter((m) => m.role === "user").length;
  await find.click();
  await until(() => saved().messages.filter((m) => m.role === "user").length > sentBefore, 5000);
  await until(replying, 3000);
  await until(async () => !(await replying()), 20000);
  await until(() => saved().messages.at(-1)?.role === "assistant", 5000);
  const refreshed = { tabs: (await header()).tabs, sent: saved().messages.filter((m) => m.role === "user").at(-1)?.text };
  check(same({ ...refreshed, sent: isFind(refreshed.sent) }, { tabs: ["Chat*", "Spec", "Tests"], sent: true }), "Refresh tests asks the agent to find them again, and shows the chat", refreshed);
  await tab("Tests").click();

  // ---- each chat has its own tab: another chat shows Chat; back on this one, Tests
  await page.locator('.tree .row[data-title="Other"] .row-main').click();
  await page.locator(".main-header .main-tab", { hasText: "Chat" }).waitFor();
  const other = (await header()).tabs;
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await until(async () => same((await header()).tabs, ["Chat", "Spec", "Tests*"]), 3000);
  check(same(other, ["Chat*", "Spec", "Tests"]) && same((await header()).tabs, ["Chat", "Spec", "Tests*"]) && (await page.locator(".tests .test-suite").count()) === 3, "each chat keeps the tab it shows: another shows Chat, and this one still Tests", { other, back: (await header()).tabs });

  // ---- in spec mode, the input on Tests sends what's typed as it is, not as an item of the spec
  await tab("Chat").click();
  await toggle.getByText("Spec", { exact: true }).click();
  await until(() => settingsFile().mode === "spec", 3000);
  const specTop = () => page.locator(".messages:not([hidden]) > .messages-inner > *").first().evaluate((el) => el.classList.contains("system-prompt-card") && el.textContent).catch(() => null);
  await until(async () => (await specTop()) === "System prompt", 3000);
  check((await specTop()) === "System prompt", "a spec has the System prompt line at its top too", await specTop());
  // Each chat its own mode: this one's a spec now; another (which went by the app's) stays a conversation; back here, a spec still.
  const active = () => page.locator(".main-header .main-tab[data-state=active]").innerText();
  await page.locator('.tree .row[data-title="Other"] .row-main').click();
  await until(async () => (await active()) === "Chat", 3000);
  const otherShows = await active();
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await until(async () => (await active()) === "Spec", 3000);
  const savedModes = threads().map((t) => `${t.title}:${t.mode}`).sort();
  check(
    otherShows === "Chat" && (await active()) === "Spec" && same(savedModes, ["Other:legacy", "Tests:spec"]),
    "each chat has its own mode: this one's a spec, another stays a conversation, each saved with its chat",
    { otherShows, back: await active(), savedModes },
  );
  await tab("Chat").click();
  await toggle.getByText("Spec", { exact: true }).click();
  await until(async () => (await active()) === "Spec", 3000);
  await tab("Tests").click();
  await send(tools(mark("readme", "passed")));
  const typed = saved().messages.filter((m) => m.role === "user").at(-1).text;
  await settle(["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"]);
  check(/^\[\d+\] \/tool test_status/.test(typed) && same(read(STATES).readme, { state: "passed" }), "in spec mode, Tests' input sends what's typed as a chat's message, numbered as every message is", typed.slice(0, 40));
  await tab("Chat").click();
  await toggle.getByText("Chat", { exact: true }).click();
  // The chat's a conversation again; new chats still start as specs.
  await until(() => saved().mode === "legacy", 3000);
  await tab("Tests").click();

  // ---- suites in a group, a level down: shown under it, a level in; marked as group/suite; the group's line, how they went
  const grouped = (chat) =>
    tools([
      "test_suites",
      {
        suites: [
          { name: "strings", description: "Trimming", files: ["test/strings.test.js"] },
          { name: "math", description: "Adding", files: ["test/math.test.js"] },
          { name: "readme", description: "The readme", files: ["README.md"] },
          { name: "e2e", description: "End to end", suites: [{ name: "sidebar", description: "The sidebar", files: ["e2e/app.js"] }, ...(chat ? [{ name: "chat", description: "The chat", files: ["README.md"] }] : [])] },
        ],
      },
    ]);
  await send(grouped(true));
  const all = ["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"];
  await settle([...all, "e2e (End to end): -", "sidebar (The sidebar): -", "chat (The chat): -"]);
  const levels = await page.evaluate(() => {
    const x = (name) => [...document.querySelectorAll(".tests .test-suite")].find((el) => el.querySelector(".test-name").textContent === name).querySelector(".test-name").getBoundingClientRect().left;
    return { group: x("e2e"), child: x("sidebar"), top: x("math") };
  });
  check(
    levels.child > levels.group && levels.group === levels.top && same(read(SUITES).e2e, { description: "End to end", suites: { sidebar: { description: "The sidebar", files: ["e2e/app.js"] }, chat: { description: "The chat", files: ["README.md"] } } }),
    "a group: its line where the others are, its suites under it a level in; cached in .void/tests.json with its suites in it",
    { levels, cached: read(SUITES).e2e },
  );
  await send(tools(mark("e2e", "passed"), mark("e2e/sidebar", "passed"), mark("e2e/chat", "failed", "It broke")));
  check(
    same(calls("test_status"), ["error: e2e is a group: mark its suites, as e2e/<suite>.", "output-available", "output-available"]),
    "test_status marks a grouped suite as group/suite, and refuses the group itself",
    calls("test_status"),
  );
  await settle([...all, "e2e (End to end): Failed", "sidebar (The sidebar): Passed", "chat (The chat): Failed"]);
  check(
    same(await shown(), [...all, "e2e (End to end): Failed", "sidebar (The sidebar): Passed", "chat (The chat): Failed"]) &&
      (await suite("chat").locator(".test-failure").innerText()) === "It broke" &&
      same(read(STATES), { strings: { state: "failed", message: "trim() kept the spaces" }, readme: { state: "passed" }, "e2e/sidebar": { state: "passed" }, "e2e/chat": { state: "failed", message: "It broke" } }),
    "a group's line shows failed when one of its suites failed; .void/test-state.json has them as group/suite",
    { shown: await shown(), states: read(STATES) },
  );
  await send(tools(mark("e2e/chat", "passed")));
  await settle([...all, "e2e (End to end): Passed", "sidebar (The sidebar): Passed", "chat (The chat): Passed"]);
  check(same(await shown(), [...all, "e2e (End to end): Passed", "sidebar (The sidebar): Passed", "chat (The chat): Passed"]), "and passed once all of them passed", await shown());
  await suite("e2e").locator(".test-line").first().click();
  const closed = await page.locator(".tests .test-suite").count();
  await suite("e2e").locator(".test-line").first().click();
  check(closed === 4 && (await page.locator(".tests .test-suite").count()) === 6, "a group's line, clicked, hides its suites; again, shows them", closed);
  await send("/system");
  system = saved().messages.at(-1).text;
  check(
    ["- e2e: End to end", "  - e2e/sidebar: The sidebar (e2e/app.js), passed", "  - e2e/chat: The chat (README.md), passed"].every((line) => system.includes(line)),
    "the agent's told a group's suites under it, as group/suite",
    system.slice(-300),
  );
  // Recorded again without one: it goes, with how it went.
  await send(grouped(false));
  await settle([...all, "e2e (End to end): Passed", "sidebar (The sidebar): Passed"]);
  check(!("e2e/chat" in read(STATES)) && read(STATES)["e2e/sidebar"]?.state === "passed", "a grouped suite gone goes with how it went; the rest keep theirs", read(STATES));
  await send(tools(suites(["strings", "Trimming", "test/strings.test.js"], ["math", "Adding", "test/math.test.js"], ["readme", "The readme", "README.md"])));
  await settle(all);

  // ---- before there's a chat: the new chat's page (a spec's, now) has the tabs too, and Tests shows the worktree's tests as cached
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.waitForSelector(".new-chat");
  const newChatTabs = (await header()).tabs;
  await page.fill(".new-chat textarea", "Kept while Tests shows");
  await tab("Tests").click();
  await settle(["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"]);
  const beforeChat = await shown();
  const newChatRefresh = await find.innerText().catch(() => null);
  await tab("Spec").click();
  const kept = await page.locator(".new-chat textarea").inputValue().catch(() => null);
  check(
    same(newChatTabs, ["Spec*", "Tests"]) && same(beforeChat, ["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"]) && newChatRefresh === "Refresh tests" && kept === "Kept while Tests shows",
    "the new chat's page has Spec and Tests; Tests shows the worktree's tests as its .void has them, with Refresh tests under them, and back on Spec, what was typed is still there",
    { newChatTabs, beforeChat, newChatRefresh, kept },
  );
  await page.fill(".new-chat textarea", "");

  // ---- a new worktree's page: its folder's tests (none cached there yet: the button), which starts a chat to find them, on its Tests tab
  const project = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("demo")') });
  const newWorktree = async () => {
    await project.hover();
    await project.getByRole("button", { name: "New worktree", exact: true }).click();
    await page.waitForSelector(".new-chat");
  };
  await newWorktree();
  await tab("Tests").click();
  await find.waitFor({ timeout: 5000 }).catch(() => {});
  const before = new Set(threads().map((t) => t.id));
  await find.click();
  const started = await until(() => threads().find((t) => !before.has(t.id)), 15000);
  await until(async () => same((await header()).tabs, ["Chat*", "Spec", "Tests"]) && (await page.locator(".thread-composer").count()) === 1, 10000);
  check(
    started?.messages[0]?.text === `[1] ${FIND}` && started.worktreePath && started.worktreePath !== REPO && same((await header()).tabs, ["Chat*", "Spec", "Tests"]),
    "on a new worktree's page with none cached, the button starts a chat in a new worktree with the message to find them, shown on Chat",
    { first: started?.messages[0]?.text, worktree: started?.worktreePath, tabs: (await header()).tabs },
  );

  // ---- with the folder's tests cached: a new worktree's page shows them, each cleared; the new worktree has them, not how they went
  fs.mkdirSync(path.join(MAIN, ".void"), { recursive: true });
  fs.writeFileSync(path.join(MAIN, ".void", ".gitignore"), ".gitignore\ntests.json\ntest-state.json\n");
  fs.writeFileSync(path.join(MAIN, ".void", "tests.json"), JSON.stringify({ unit: { description: "The units", files: ["README.md"] } }));
  fs.writeFileSync(path.join(MAIN, ".void", "test-state.json"), JSON.stringify({ unit: { state: "passed" } }));
  await newWorktree();
  await tab("Tests").click();
  await settle(["unit (The units): -"]);
  const fresh = await shown();
  await tab("Spec").click();
  const before2 = new Set(threads().map((t) => t.id));
  await page.fill(".new-chat textarea", "A chat in a new worktree");
  await page.press(".new-chat textarea", "Enter");
  const made = await until(() => threads().find((t) => !before2.has(t.id) && t.worktreePath), 15000);
  const has = (file) => !!made && fs.existsSync(path.join(made.worktreePath, ".void", file));
  check(
    same(fresh, ["unit (The units): -"]) && has("tests.json") && !has("test-state.json"),
    "a new worktree's page shows its folder's tests, each cleared; the worktree made has which tests there are, and not how they went",
    { fresh, tests: has("tests.json"), states: has("test-state.json"), worktree: made?.worktreePath },
  );

  // Back to the first chat.
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await until(async () => same((await header()).tabs, ["Chat", "Spec", "Tests*"]), 3000);

  // ---- nothing else of the agent's replies shows; Chat shows the chat as it went
  const viewText = await page.locator(".messages:not([hidden])").innerText();
  check(!viewText.includes("(mock) got:") && !viewText.includes("Tool result") && !viewText.includes("You are a coding agent"), "tests mode shows the suites, and nothing else of the agent's replies", viewText.slice(0, 300));
  await tab("Chat").click();
  await page.locator(".messages .message", { hasText: "/system" }).first().waitFor({ timeout: 5000 }).catch(() => {});
  check(
    (await page.locator(".tests-view").count()) === 0 && (await page.locator(".messages .message").count()) > 0 && same((await header()).tabs, ["Chat*", "Spec", "Tests"]),
    "Chat shows the chat as the conversation it is",
    await page.locator(".messages .message").count(),
  );

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
