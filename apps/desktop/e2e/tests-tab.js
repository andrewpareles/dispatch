// The Tests tab, driven through the mock model (--mock-ai) in the built app, hidden: over the chat, Back at the left, then
// its tabs side by side: the chat's, Spec Manager, showing it as its mode has it (a conversation or a spec, the other a
// right-click away), then Tests and +, always there, each chat's own;
// on Tests, the chat's worktree's test suites, as its .void/tests.json caches them, a line each with
// how it went (.void/test-state.json, which git leaves out, as it does tests.json), cleared at first;
// with none cached, or none found, the tab empty (EmptyState): that, in its middle, with Refresh under it, which has the
// agent find them and shows the chat; with some, their counts with Refresh at their right; the agent's
// test_suites recording them and test_status marking each passed, failed with what failed, or
// cleared, and what each refuses; what the agent's told; a suite's files, once its line's clicked;
// the input sending as it does in a chat, in spec mode too; nothing else of the agent's replies;
// and before there's a chat, on the new chat's page in a worktree, the tests of the worktree as cached, with Refresh
// disabled there ("Start a chat to refresh"); a new worktree's page, the project's Kanban, has no tabs; and a task started
// there has the tests of the folder its worktree's made from, each cleared (not their states).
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
const ELSE = path.join(WORK, "demo-else");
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
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO], ["worktree", "add", "-q", "-b", "else", ELSE]])
  execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Its chats show as conversations (Chat), not specs, until it picks Spec Manager.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Tests", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
// Another chat, a task of its own, in another worktree (one in this one would be its task's agent).
const OTHER = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${OTHER}.json`),
  JSON.stringify({ id: OTHER, projectId: "p-demo", worktreePath: ELSE, worktreeLabel: "else", title: "Other", createdAt: at + 1, updatedAt: at + 1, readAt: at + 1, messages: [] }),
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
/** The message Refresh sends: those words, numbered as every message is. */
const isFind = (text) => typeof text === "string" && /^\[text \d+\] /.test(text) && text.replace(/^\[text \d+\] /, "") === FIND;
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
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("Tests")') }).click();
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

  // ---- over the chat, Back at its left, its arrow as far in as the column's tabs' words are; then its tabs, side by side:
  // the chat's, Spec Manager (no ×), showing it as its mode has it (a conversation, here; a spec a right-click away), Tests and +
  const toggle = page.locator(".main-header .main-tab-list");
  /** A header tab by its name; Chat, the chat's showing it as a conversation. */
  const tab = (name) => (name === "Chat" ? page.locator('.main-header .main-tab[data-view="chat"]') : page.locator(".main-header .main-tab", { hasText: name }));
  const header = () =>
    page.evaluate(() => {
      const tabs = [...document.querySelectorAll(".main-header .main-tab")];
      const left = (el) => el.getBoundingClientRect().left;
      // Back, then the tabs and + (a new agent), in order.
      const items = [...document.querySelectorAll(".main-header :is(.bar-back, .main-tab-item, .main-tab-add)")];
      // Where there's no header (the Kanban) or no column, none.
      const back = document.querySelector(".main-header .bar-back svg");
      const side = document.querySelector(".side-tabs .side-tab .label");
      return {
        // Each by its name, the chat's with "(chat)" while it shows the chat as a conversation; the shown one starred.
        tabs: tabs.map((t) => `${t.textContent}${t.dataset.view === "chat" ? " (chat)" : ""}${t.dataset.state === "active" ? "*" : ""}`),
        closes: document.querySelectorAll(".main-header .main-tabs button[aria-label^='Close']").length,
        // After Back, each starts where the one before it ends.
        inRow: items.every((el, i) => i < 2 || Math.abs(left(el) - items[i - 1].getBoundingClientRect().right) < 0.5),
        // Back's arrow as far in from the chat's left as the column's first tab's words are from its left.
        inset: back && Math.round((left(back) - left(document.querySelector(".main-pane"))) * 2) / 2,
        sideInset: side && Math.round((left(side) - left(document.querySelector(".side-tabs"))) * 2) / 2,
        firstAtLeft: document.querySelector(".main-header")?.firstElementChild?.classList.contains("bar-back"),
      };
    });
  // The column's tabs to measure against: it starts closed, so its button opens it (on a new tab), and closes it after.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-tabs .side-tab").first().waitFor();
  const atFirst = await header();
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });
  check(
    same(atFirst.tabs, ["Spec Manager (chat)*", "Tests"]) && atFirst.closes === 0 && atFirst.inRow && atFirst.inset === atFirst.sideInset && atFirst.firstAtLeft,
    "over the chat, Back at its header's left, its arrow as far in as the column's tabs' words; then its tabs side by side: Spec Manager (shown, the chat as a conversation, with no ×), Tests and +",
    atFirst,
  );
  await tab("Tests").click();
  // With none looked for yet, the tab's empty: that, in its middle, and Refresh under it; with none found, that.
  const find = page.locator(".tests-view .tests-refresh");
  const noneFound = page.locator(".tests-view .empty-state p");
  await find.waitFor({ timeout: 5000 }).catch(() => {});
  const empty = {
    header: await header(),
    placeholder: await page.locator(".thread-composer textarea").getAttribute("placeholder"),
    button: await find.evaluate((el) => ({ text: el.textContent, icon: !!el.querySelector("svg.lucide-refresh-cw"), button: el.classList.contains("button") })).catch(() => null),
    said: await noneFound.innerText().catch(() => null),
    // Under the line, both in the middle of the column.
    placed: await find
      .evaluate((el) => {
        const button = el.getBoundingClientRect();
        const line = document.querySelector(".tests-view .empty-state p").getBoundingClientRect();
        const column = document.querySelector(".messages-inner").getBoundingClientRect();
        const middle = (r) => r.left + r.width / 2;
        return { under: button.top >= line.bottom, centered: Math.abs(middle(button) - middle(line)) <= 1 && Math.abs(middle(line) - middle(column)) <= 1 };
      })
      .catch(() => null),
  };
  check(
    same(empty.header.tabs, ["Spec Manager (chat)", "Tests*"]) && settingsFile().mode === "legacy" && empty.placeholder === "Ask about the tests" && same(empty.button, { text: "Refresh", icon: true, button: true }) &&
      empty.said === "Not scanned for tests yet" && same(empty.placed, { under: true, centered: true }),
    "Tests shows the worktree's tests; with none looked for yet, it's empty: Not scanned for tests yet, in its middle, and Refresh under it",
    { ...empty, settings: settingsFile() },
  );
  await shot("empty");
  await find.click();
  await until(() => saved().messages.some((m) => m.role === "user" && isFind(m.text)), 5000);
  // Its reply started, then ended: sent, it's only asked for, which a moment can come before.
  await until(replying, 3000);
  await until(async () => !(await replying()), 20000);
  await until(() => saved().messages.at(-1)?.role === "assistant", 5000);
  const afterFind = { tabs: (await header()).tabs, shown: await page.locator(".messages:not([hidden]) .spec-item", { hasText: FIND }).count(), mode: saved().mode };
  check(
    saved().messages[0]?.text === `[text 1] ${FIND}` && same(afterFind.tabs, ["Spec Manager*", "Tests"]) && afterFind.shown === 1 && afterFind.mode === "spec",
    "Refresh sends the agent an item of the chat's spec, to find the tests and record them, and shows the spec (Chat goes, a right-click away), where it's seen going out",
    { sent: saved().messages.map((m) => m.text.slice(0, 50)), ...afterFind },
  );
  await tab("Tests").click();
  check((await find.count()) === 1, "with none recorded yet, Tests still has the button", await find.count());

  // ---- what the agent's told, with nothing cached yet
  await send("/system");
  let system = saved().messages.at(-1).text;
  check(
    ["The user sees this worktree's test suites in a Tests tab beside the chat", "- test_suites(suites)", "- test_status(suite, passed | failed | cleared, message)", "Nothing's cached yet: when you run tests, find them, and record them with test_suites first (none, if there are none)."].every((line) => system.includes(line)),
    "the agent's told the user sees the suites in the Tests tab, its two tools to keep it up to date with, and to find the tests first when it runs them",
    system.slice(-900),
  );


  // ---- none found: recorded as such, and Tests says so, with the button to look again; the agent's told
  await send(tools(["test_suites", { suites: [] }]));
  await noneFound.waitFor({ timeout: 5000 }).catch(() => {});
  const nothing = { said: await noneFound.innerText().catch(() => null), button: await find.innerText().catch(() => null), cached: read(SUITES), result: saved().messages.at(-1).parts?.find((p) => p.type === "tool-test_suites")?.output };
  await send("/system");
  check(
    nothing.said === "No tests found" && nothing.button === "Refresh" && same(nothing.cached, {}) && nothing.result === "Recorded that it has no tests." && saved().messages.at(-1).text.includes("None are cached: the worktree had no tests when they were last looked for."),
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
  check((await find.innerText()) === "Refresh", "at their counts' right, always, Refresh, to have the agent find them again", await find.innerText());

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
  // Over them, as a test run reports: how many passed, failed and haven't run, Refresh at their right; a bar of each's share under them.
  const summary = await page.evaluate(() => {
    const view = document.querySelector(".tests-view");
    const box = (s) => view.querySelector(s).getBoundingClientRect();
    const middle = (s) => box(s).top + box(s).height / 2;
    return {
      counts: [...view.querySelectorAll(".tests-summary .tests-count")].map((c) => c.textContent),
      bar: [...view.querySelectorAll(".tests-bar > span")].map((b) => `${b.dataset.state} ${b.style.flexGrow}`),
      buttons: view.querySelectorAll(".tests-summary button").length,
      order:
        Math.abs(middle(".tests-refresh") - middle(".tests-summary")) <= 1 &&
        box(".tests-refresh").left > box(".tests-summary").right &&
        box(".tests-head").bottom <= box(".tests-bar").top &&
        box(".tests-bar").bottom <= box(".tests").top,
      mono: getComputedStyle(view.querySelector(".test-name")).fontFamily.includes("monospace"),
    };
  });
  check(
    same(summary, { counts: ["1 passed", "1 failed", "1 not run"], bar: ["passed 1", "failed 1", "cleared 1"], buttons: 0, order: true, mono: true }),
    "over the suites: 1 passed, 1 failed, 1 not run, Refresh at their right, and a bar of each's share under them; the suites' names as code",
    summary,
  );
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

  // ---- Refresh, with some cached: the agent's asked to find them again, and the spec shows, where it's seen going out
  const sentBefore = saved().messages.filter((m) => m.role === "user").length;
  await find.click();
  await until(() => saved().messages.filter((m) => m.role === "user").length > sentBefore, 5000);
  await until(replying, 3000);
  await until(async () => !(await replying()), 20000);
  await until(() => saved().messages.at(-1)?.role === "assistant", 5000);
  const refreshed = { tabs: (await header()).tabs, sent: saved().messages.filter((m) => m.role === "user").at(-1)?.text };
  check(same({ ...refreshed, sent: isFind(refreshed.sent) }, { tabs: ["Spec Manager*", "Tests"], sent: true }), "Refresh asks the agent to find them again, and shows the spec", refreshed);
  await tab("Tests").click();

  // ---- each chat has its own tab: another chat shows its chat, a conversation; back on this one, Tests
  await page.locator('.tree .row[data-title="Other"] .row-main').click();
  await tab("Chat").waitFor();
  const other = (await header()).tabs;
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("Tests")') }).click();
  await until(async () => same((await header()).tabs, ["Spec Manager", "Tests*"]), 3000);
  check(same(other, ["Spec Manager (chat)*", "Tests"]) && same((await header()).tabs, ["Spec Manager", "Tests*"]) && (await page.locator(".tests .test-suite").count()) === 3, "each chat keeps the tab it shows: another shows its chat, a conversation, and this one still Tests", { other, back: (await header()).tabs });

  // ---- in spec mode (this chat's, since Refresh), the input on Tests sends what's typed as it is, not as an item of the spec
  await tab("Spec Manager").click();
  await page.locator(".messages:not([hidden]) .spec").waitFor({ timeout: 3000 });
  const specTop = await page.locator(".messages:not([hidden]) :is(.system-prompt-card, .instructions)").count();
  check(specTop === 0, "a spec's System prompt line is only the worktree's AGENTS.md and CLAUDE.md, so with neither, none", specTop);
  // Each chat its own mode: this one's a spec now; another (which went by the app's) stays a conversation; back here, a spec still.
  /** What the tab shown shows: "chat" (a conversation), "spec", or "tests". */
  const active = () => page.locator(".main-header .main-tab[data-state=active]").getAttribute("data-view");
  await page.locator('.tree .row[data-title="Other"] .row-main').click();
  await until(async () => (await active()) === "chat", 3000);
  const otherShows = await active();
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("Tests")') }).click();
  await until(async () => (await active()) === "spec", 3000);
  const savedModes = threads().map((t) => `${t.title}:${t.mode}`).sort();
  check(
    otherShows === "chat" && (await active()) === "spec" && same(savedModes, ["Other:legacy", "Tests:spec"]),
    "each chat has its own mode: this one's a spec, another stays a conversation, each saved with its chat",
    { otherShows, back: await active(), savedModes },
  );
  await tab("Tests").click();
  await send(tools(mark("readme", "passed")));
  const typed = saved().messages.filter((m) => m.role === "user").at(-1).text;
  await settle(["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"]);
  check(/^\[text \d+\] \/tool test_status/.test(typed) && same(read(STATES).readme, { state: "passed" }), "in spec mode, Tests' input sends what's typed as a chat's message, numbered as every message is", typed.slice(0, 40));
  // Shown as a conversation again, from Spec Manager's right-click menu's Chat mode.
  await tab("Spec Manager").click();
  await tab("Spec Manager").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Chat mode" }).click();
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

  // ---- before there's a chat: New chat opens the project's Kanban, with no tabs; the worktree's new chat page (picked in its
  // box; a spec's, now) has them, and Tests shows the worktree's tests as cached
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.waitForSelector(".kanban .new-chat");
  const kanbanTabs = (await header()).tabs;
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForSelector(".new-chat:not(.docked)");
  const newChatTabs = (await header()).tabs;
  await page.fill(".new-chat textarea", "Kept while Tests shows");
  await tab("Tests").click();
  await settle(["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"]);
  const beforeChat = await shown();
  const newChatRefresh = await find.innerText().catch(() => null);
  // With no chat to ask yet, Refresh is disabled: dimmed, its tooltip saying to start one, and clicked, nothing starts.
  const refreshOff = await find.evaluate((el) => ({ aria: el.getAttribute("aria-disabled"), opacity: getComputedStyle(el).opacity })).catch(() => null);
  await find.hover();
  const refreshTip = await page.locator(".tooltip").innerText({ timeout: 3000 }).catch(() => null);
  const chatsBefore = threads().length;
  // Forced: Playwright waits for an aria-disabled button to be enabled; a person just clicks it.
  await find.click({ force: true });
  await sleep(1000);
  const startedNone = threads().length === chatsBefore && (await page.locator(".new-chat").count()) === 1;
  await page.mouse.move(0, 0);
  await tab("Spec Manager").click();
  const kept = await page.locator(".new-chat textarea").inputValue().catch(() => null);
  check(
    same(kanbanTabs, []) && same(newChatTabs, ["Spec Manager*", "Tests"]) && same(beforeChat, ["strings (Trimming): Failed", "math (Adding): -", "readme (The readme): Passed"]) && newChatRefresh === "Refresh" && kept === "Kept while Tests shows",
    "the Kanban has no tabs; a worktree's new chat page has Spec Manager and Tests; Tests shows the worktree's tests as its .void has them, with Refresh over them, and back on Spec Manager, what was typed is still there",
    { kanbanTabs, newChatTabs, beforeChat, newChatRefresh, kept },
  );
  check(
    refreshOff?.aria === "true" && refreshOff.opacity === "0.4" && refreshTip === "Start a chat to refresh" && startedNone,
    "before there's a chat, Refresh is disabled: dimmed, its tooltip \"Start a chat to refresh\", and clicked, no chat starts",
    { refreshOff, refreshTip, startedNone },
  );
  await page.fill(".new-chat textarea", "");

  // ---- a new worktree's page, the project's Kanban: no tabs, so no Tests
  const project = page.locator(".tree .row.depth-0", { has: page.locator('.label:text-is("demo")') });
  await project.hover();
  await project.locator(".row-main").click();
  await page.waitForSelector(".kanban .new-chat");
  const onKanban = { tabs: (await header()).tabs, tests: await page.locator(".tests-view").count() };
  check(same(onKanban, { tabs: [], tests: 0 }), "a new worktree's page is the project's Kanban: no tabs, Tests' neither", onKanban);

  // ---- with the folder's tests cached: a task started on the Kanban has them in its new worktree, each cleared, not how they went
  fs.mkdirSync(path.join(MAIN, ".void"), { recursive: true });
  fs.writeFileSync(path.join(MAIN, ".void", ".gitignore"), ".gitignore\ntests.json\ntest-state.json\n");
  fs.writeFileSync(path.join(MAIN, ".void", "tests.json"), JSON.stringify({ unit: { description: "The units", files: ["README.md"] } }));
  fs.writeFileSync(path.join(MAIN, ".void", "test-state.json"), JSON.stringify({ unit: { state: "passed" } }));
  const before2 = new Set(threads().map((t) => t.id));
  await page.fill(".kanban .new-chat textarea", "A chat in a new worktree");
  await page.press(".kanban .new-chat textarea", "Enter");
  const made = await until(() => threads().find((t) => !before2.has(t.id) && t.worktreePath), 15000);
  // Its chat, once it's made (its page shows at once, quiet until then).
  await page.locator(".thread-composer textarea").waitFor({ timeout: 10000 });
  await tab("Tests").click();
  await settle(["unit (The units): -"]);
  const fresh = await shown();
  const has = (file) => !!made && fs.existsSync(path.join(made.worktreePath, ".void", file));
  check(
    same(fresh, ["unit (The units): -"]) && has("tests.json") && !has("test-state.json"),
    "a task started in a new worktree shows its folder's tests, each cleared: the worktree made has which tests there are, and not how they went",
    { fresh, tests: has("tests.json"), states: has("test-state.json"), worktree: made?.worktreePath },
  );

  // Back to the first chat.
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("Tests")') }).click();
  await until(async () => same((await header()).tabs, ["Spec Manager (chat)", "Tests*"]), 3000);

  // ---- nothing else of the agent's replies shows; Chat shows the chat as it went
  const viewText = await page.locator(".messages:not([hidden])").innerText();
  check(!viewText.includes("(mock) got:") && !viewText.includes("Tool result") && !viewText.includes("You are a coding agent"), "tests mode shows the suites, and nothing else of the agent's replies", viewText.slice(0, 300));
  await tab("Chat").click();
  await page.locator(".messages .message", { hasText: "/system" }).first().waitFor({ timeout: 5000 }).catch(() => {});
  check(
    (await page.locator(".tests-view").count()) === 0 && (await page.locator(".messages .message").count()) > 0 && same((await header()).tabs, ["Spec Manager (chat)*", "Tests"]),
    "its tab shows the chat as the conversation it is",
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
