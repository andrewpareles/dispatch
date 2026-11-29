// Tests mode, driven through the mock model (--mock-ai) in the built app, hidden: the header's switch,
// Legacy | Spec, then after a line, Tests; the chat's worktree's test suites, as its .void/tests.json
// caches them, a line each with how it went (.void/test-state.json, which git leaves out, as it does
// tests.json), cleared at first; the agent's
// test_suites recording them and test_status marking each passed, failed with what failed, or
// cleared, and what each refuses; what the agent's told; a suite's files, once its line's clicked;
// and nothing else of the agent's replies. Usage: node e2e/tests-mode.js [shots-prefix]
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
const WORK = path.join(TMP, "tests-mode");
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Tests", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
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
const calls = (name) => (saved().messages.at(-1)?.parts ?? []).filter((p) => p.type === `tool-${name}`).map((p) => (p.state === "output-error" ? `error: ${p.errorText}` : p.state));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA },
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
  /** The suites as shown: each one's name, what it tests, and how it went, by its icon. */
  const shown = () =>
    page
      .locator(".tests .test-suite")
      .evaluateAll((els) => els.map((el) => `${el.querySelector(".test-name").textContent} (${el.querySelector(".test-description").textContent}): ${el.querySelector(".test-state").getAttribute("aria-label") ?? "-"}`));
  const suite = (name) => page.locator(".tests .test-suite", { has: page.locator(`.test-name:text-is("${name}")`) });
  const settle = (want) => until(async () => same(await shown(), want) && want, 5000);

  // ---- the switch: Legacy | Spec, then after a line, Tests, each as wide as the widest
  const toggle = page.locator(".main-header .mode-toggle");
  const parts = await toggle.evaluate((el) => [...el.children].map((c) => ({ text: c.textContent, line: c.classList.contains("mode-toggle-line"), width: Math.round(c.getBoundingClientRect().width) })));
  check(
    same(parts.map((p) => (p.line ? "|" : p.text)), ["Legacy", "Spec", "|", "Tests"]) && new Set(parts.filter((p) => !p.line).map((p) => p.width)).size === 1 && parts[2].width === 1,
    "the chat's header's switch: Legacy | Spec, then after a line, Tests, each as wide as the widest",
    parts,
  );
  await toggle.getByText("Tests", { exact: true }).click();
  await until(() => settingsFile().mode === "tests", 3000);
  await page.locator(".tests-view > .empty").waitFor({ timeout: 5000 }).catch(() => {});
  const empty = { placeholder: await page.locator(".thread-composer textarea").getAttribute("placeholder"), hint: await page.locator(".tests-view > .empty").innerText().catch(() => null) };
  check(
    settingsFile().mode === "tests" && empty.placeholder === "Ask about the tests" && empty.hint === "No tests yet: ask the agent to find them.",
    "Tests switches it, and is remembered; with nothing cached in .void yet, the chat says to ask the agent to find them",
    { settings: settingsFile(), ...empty },
  );
  await shot("empty");

  // ---- what the agent's told, with nothing cached yet
  await send("/system");
  let system = saved().messages.at(-1).text;
  check(
    ["The user is looking at this worktree's tests", "- test_suites(suites)", "- test_status(suite, passed | failed | cleared, message)", "Nothing's cached yet: find the project's tests, and record them with test_suites"].every((line) => system.includes(line)) && !system.includes("item_status"),
    "the agent's told the user sees the suites and what it marks them with, its two tools, and that it's to find the tests first",
    system.slice(-900),
  );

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
    "passed shows a check, failed a cross with what failed under it, the rest nothing",
    { shown: await shown(), failure, colors },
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
  await line.click();
  check(
    files === "test/strings.test.js" && (await suite("strings").locator(".test-files").count()) === 0 && overFailure === plain && overLine !== plain,
    "a suite's line turns gray while it's hovered, not what's under it; clicked, it opens its files, and again closes them",
    { files, plain, overFailure, overLine },
  );

  // ---- nothing else of the agent's replies shows; Legacy shows the chat as it went
  const viewText = await page.locator(".messages").innerText();
  check(!viewText.includes("(mock) got:") && !viewText.includes("Tool result") && !viewText.includes("You are a coding agent"), "tests mode shows the suites, and nothing else of the agent's replies", viewText.slice(0, 300));
  await toggle.getByText("Legacy", { exact: true }).click();
  await page.locator(".messages .message", { hasText: "/system" }).first().waitFor({ timeout: 5000 }).catch(() => {});
  check((await page.locator(".tests-view").count()) === 0 && (await page.locator(".messages .message").count()) > 0, "Legacy shows the chat as the conversation it is", await page.locator(".messages .message").count());

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
