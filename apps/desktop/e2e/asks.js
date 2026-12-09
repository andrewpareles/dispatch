// The agent's tools for the user: ask_user_options (questions with options, and an answer of one's own),
// ask_user_env_var (a secret typed into a hidden field, set for commands and hidden from the agent),
// and ask_user_text; and the orange line under a worktree saying what its chats wait on.
// The mock model calls a tool for "/tool <name> <json>".
// Usage: node e2e/asks.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "asks");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const FEATURE = path.join(WORK, "demo-feature");
const OTHER = path.join(WORK, "demo-other");
const OUT = path.join(TMP, "shots");
const SECRET = "s3cret-value-123";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "feature", FEATURE);
git(REPO, "worktree", "add", "-qb", "other", OTHER);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const chat = (id, title, worktreePath, minutesAgo) => {
  const at = Date.now() - minutesAgo * 60_000;
  const thread = {
    id,
    projectId: "p-demo",
    worktreePath,
    worktreeLabel: path.basename(worktreePath).replace("demo-", ""),
    title,
    createdAt: at,
    updatedAt: at,
    readAt: at,
    messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }],
  };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(thread));
  return thread;
};
const A = chat("aaaaaaaa-0000-4000-8000-000000000001", "Plan the API", FEATURE, 30);
const B = chat("bbbbbbbb-0000-4000-8000-000000000002", "Fix the tests", FEATURE, 20);
const C = chat("cccccccc-0000-4000-8000-000000000003", "Other work", OTHER, 10);
const threadFile = (t) => fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8");
const saved = (t) => JSON.parse(threadFile(t));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(100);
    }
    return got;
  };
  // A worktree's group, by its row's name: its first chat's.
  const NAMES = { feature: "Plan the API", other: "Other work" };
  const worktree = (label) => page.locator(".group:not(:has(.group))", { has: page.locator(`.row-main .label:text-is("${NAMES[label]}")`) });
  // A worktree's row: an orange dot while a chat of it waits on the user; its tooltip says for what, a line per chat ("what · chat").
  const waitingIn = (label) => worktree(label).locator(".row-main").first().locator(".activity.waiting");
  const waitingText = async (label) => ((await waitingIn(label).count()) ? tooltip(waitingIn(label)) : null);
  /** The sidebar row that opens the chat titled `title`: a task's, its first chat's. */
  const chatRow = (title) => page.locator(`.tree .row[data-title="${title}"]`);
  /** The shown task's tab over its chat: its own chat's (Spec Manager), or an agent's (Agent 1…). */
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText({ timeout: 2000 }).catch(() => null);
  // Its other chats, its agents, have no rows: they're its tabs (Fix the tests, Plan the API's agent).
  const AGENTS = { "Fix the tests": ["Plan the API", "Agent 1"] };
  const open = async (title) => {
    const [task, tab] = AGENTS[title] ?? [title, "Spec Manager"];
    await chatRow(task).locator(".row-main").click();
    await page.locator(`.tree .row.selected[data-title="${task}"]`).waitFor();
    if (tab !== "Spec Manager") await page.locator(".main-header .main-tab", { hasText: tab }).click();
    await until(async () => (await shownTab()) === tab);
  };
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  const replyDone = (t) => until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), t.id)) && saved(t).messages.at(-1)?.role === "assistant", 15000);
  const tooltip = async (locator) => {
    // From elsewhere: a tooltip opens as the pointer comes onto what it's for, not if it's there already.
    await page.mouse.move(700, 800);
    await locator.hover();
    const text = await until(async () => (await page.locator(".tooltip").count()) > 0 && (await page.locator(".tooltip").first().innerText()));
    await page.mouse.move(700, 800);
    await until(async () => (await page.locator(".tooltip").count()) === 0, 2000);
    return text;
  };

  await worktree("feature").locator(".row-main").first().click();
  await open("Plan the API");

  // ---- ask_user_options: each question with its options, and a box for an answer of one's own
  const questions = {
    questions: [
      {
        question: "Which database should we use?",
        header: "Database",
        options: [
          { label: "Postgres", description: "What production runs" },
          { label: "SQLite", description: "No server to run" },
        ],
      },
      { question: "Which parts should change?", header: "Scope", options: [{ label: "API" }, { label: "Web" }, { label: "CLI" }], multiSelect: true },
    ],
  };
  await send(`/tool ask_user_options ${JSON.stringify(questions)}`);
  await page.locator(".questions").waitFor({ timeout: 8000 });
  const shown = await page.locator(".question").evaluateAll((els) =>
    els.map((el) => ({
      header: el.querySelector(".question-header").innerText,
      text: el.querySelector(".question-text").innerText,
      radios: el.querySelectorAll('[role="radio"]').length,
      checkboxes: el.querySelectorAll('[role="checkbox"]').length,
      options: [...el.querySelectorAll(".question-option")].map((o) => o.innerText.replace(/\s+/g, " ").trim()),
      other: el.querySelector(".question-other").placeholder,
    })),
  );
  // Each label over its question, at its left: where the question starts doesn't hang on how long the label is.
  const labels = await page.locator(".question").evaluateAll((els) =>
    els.map((el) => {
      const chip = el.querySelector(".question-header").getBoundingClientRect();
      const words = el.querySelector(".question-text > span:last-child").getBoundingClientRect();
      return chip.bottom <= words.top && Math.round(chip.left) === Math.round(words.left);
    }),
  );
  check(labels.length === 2 && labels.every(Boolean), "each question's label is over it, at its left", labels);
  check(
    JSON.stringify(shown) ===
      JSON.stringify([
        { header: "Database", text: "Database\nWhich database should we use?", radios: 2, checkboxes: 0, options: ["Postgres What production runs", "SQLite No server to run"], other: "Something else…" },
        { header: "Scope", text: "Scope\nWhich parts should change?", radios: 0, checkboxes: 3, options: ["API", "Web", "CLI"], other: "Something else…" },
      ]),
    "the questions show in the chat: a radio button per option, checkboxes for several, and a box for an answer of one's own",
    shown,
  );
  const submit = page.locator('.questions button:has-text("Submit")');
  check(await submit.isDisabled(), "Submit waits until every question has an answer");
  await waitingIn("feature").waitFor({ timeout: 5000 }).catch(() => {});
  check((await waitingIn("feature").getAttribute("aria-label").catch(() => null)) === "1 chat waiting for you", "the worktree's row has a dot: a chat of it waits on the user", await waitingIn("feature").count());
  check((await waitingIn("feature").evaluate((el) => getComputedStyle(el).backgroundColor)) === "rgb(234, 122, 12)", "an orange one");
  check((await worktree("feature").locator(".row-main").first().innerText()).trim() === "Plan the API", "the row stays one line: no words for it under the name", await worktree("feature").locator(".row-main").first().innerText());
  check((await waitingText("feature")) === "Answer questions · Plan the API", "its tooltip says for what, and which chat", await waitingText("feature"));
  await shot("light-questions");

  const db = page.locator(".question", { hasText: "Which database" });
  await db.locator(".question-option", { hasText: "Postgres" }).click();
  await db.locator(".question-other").fill("MySQL");
  check((await db.locator('[role="radio"][aria-checked="true"]').count()) === 0, "typing an answer of one's own unpicks the option");
  await db.locator(".question-option", { hasText: "SQLite" }).click();
  check((await db.locator(".question-other").inputValue()) === "", "and picking an option clears what was typed");
  check(await submit.isDisabled(), "one question answered isn't enough");
  const scope = page.locator(".question", { hasText: "Which parts" });
  await scope.locator(".question-option", { hasText: "API" }).click();
  await scope.locator(".question-option", { hasText: "CLI" }).click();
  await scope.locator(".question-other").fill("docs");
  check(!(await submit.isDisabled()), "with both answered, Submit is on");
  await submit.click();
  await replyDone(A);
  const answered = saved(A).messages.at(-1).text;
  check(
    answered.includes(`"value":{"answers":{"Which database should we use?":"SQLite","Which parts should change?":"API, CLI, docs"}}`),
    "the agent gets each answer by its question: the option, or the options and the typed answer together",
    answered,
  );
  check((await waitingIn("feature").count()) === 0, "and the worktree no longer waits");
  const call = page.locator(".tool-call", { hasText: "Which database should we use? (+1 more)" });
  check((await call.count()) === 1, "the call reads as its first question, and how many more");
  await call.locator(".tool-call-head").click();
  const answers = (await call.locator(".tool-call-answers").innerText()).replace(/\s+/g, " ").trim();
  check(answers === "Which database should we use? SQLite Which parts should change? API, CLI, docs", "opened, it shows each question with its answer", answers);

  // Skipping tells the agent.
  await send(`/tool ask_user_options ${JSON.stringify({ questions: [questions.questions[0]] })}`);
  await page.locator(".questions").waitFor();
  check((await until(() => waitingText("feature"))) === "Answer a question · Plan the API", "one question: Answer a question", await waitingText("feature"));
  await page.click('.questions button:has-text("Skip")');
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes("The user skipped these questions."), "Skip tells the agent they were skipped", saved(A).messages.at(-1).text);

  // ---- ask_user_env_var: a hidden field; the agent's commands get it, the agent never sees it
  await send(`/tool ask_user_env_var ${JSON.stringify({ name: "DEMO_TOKEN", reason: "The tests call the demo API with it." })}`);
  await page.locator(".secret").waitFor({ timeout: 8000 });
  check((await page.locator(".secret-reason").innerText()) === "The tests call the demo API with it.", "the agent's reason shows");
  check((await page.locator(".secret-input").getAttribute("type")) === "password" && (await page.locator(".secret-input").getAttribute("placeholder")) === "DEMO_TOKEN", "in a hidden field named for the variable");
  check((await page.locator(".tool-call.asking .tool-call-title").innerText()) === "Asked for DEMO_TOKEN", "the call says what it asked for");
  check((await until(() => waitingText("feature"))) === "Enter DEMO_TOKEN · Plan the API", "the worktree's dot says it waits for DEMO_TOKEN", await waitingText("feature"));
  check(await page.locator('.secret button:has-text("Save")').isDisabled(), "Save waits for a value");
  const card = await page.locator(".secret").evaluate((el) => ({
    buttons: [...el.querySelectorAll("button")].map((b) => b.textContent),
    note: el.querySelector(".secret-note")?.textContent,
    reply: el.querySelector(".spec-reply-input")?.getAttribute("placeholder"),
  }));
  check(
    JSON.stringify(card) === JSON.stringify({ buttons: ["Save"], note: "Encrypted on your computer. The AI never sees this key.", reply: "Reply" }),
    "Save, and no Skip: a line to reply on in its place, as a spec's has",
    card,
  );
  await shot("light-secret");
  await page.fill(".secret-input", SECRET);
  await page.click('.secret button:has-text("Save")');
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes('"value":{"name":"DEMO_TOKEN","set":true}'), "the agent hears it's set", saved(A).messages.at(-1).text);
  const vars = JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"));
  check(!!vars["p-demo"]?.DEMO_TOKEN && !fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8").includes(SECRET), "it's kept for the project, not as plain text in the file", vars);
  check(!threadFile(A).includes(SECRET), "and isn't in the chat");

  await send('/tool bash {"command":"echo token=$DEMO_TOKEN"}');
  await page.locator(".approval").waitFor({ timeout: 8000 });
  check((await until(() => waitingText("feature"))) === "Allow a command · Plan the API", "a command waiting to be allowed shows too", await waitingText("feature"));
  await page.click('.approval button:has-text("Allow")');
  await replyDone(A);
  const ran = saved(A).messages.at(-1).text;
  check(ran.includes("token=[DEMO_TOKEN]") && !ran.includes(SECRET), "commands have it, and its value is hidden from their output", ran);
  check(!threadFile(A).includes(SECRET), "so it's in none of the chat");

  await send(`/tool ask_user_env_var ${JSON.stringify({ name: "DEMO_TOKEN", reason: "Again" })}`);
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes("It was already set."), "asking again for one that's set doesn't ask the user", saved(A).messages.at(-1).text);

  // Replied to instead of given: the reply goes to the agent, then the call ends with no key, and the agent goes on with the reply.
  await send(`/tool ask_user_env_var ${JSON.stringify({ name: "OTHER_TOKEN", reason: "The other API needs it." })}`);
  await page.locator(".secret").waitFor({ timeout: 8000 });
  await page.locator(".secret .spec-reply-input").fill("I don't have one, go on without it");
  await page.locator(".secret .spec-reply-input").press("Enter");
  await replyDone(A);
  await until(async () => saved(A).messages.at(-1)?.text?.includes("go on without it"), 8000);
  const replied = saved(A).messages;
  const asked = replied.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_env_var" && p.input?.name === "OTHER_TOKEN");
  check(
    replied.some((m) => m.role === "user" && /^\[text \d+\] I don't have one, go on without it$/.test(m.text)) && asked?.state === "output-error" && asked.errorText === "The user didn't give OTHER_TOKEN.",
    "a reply on the card goes to the agent, and the call ends: the user didn't give it",
    { asked, messages: replied.slice(-4).map((m) => `${m.role}: ${m.text.slice(0, 80)}`) },
  );
  check(replied.at(-1).role === "assistant" && replied.at(-1).text.includes("go on without it"), "the agent goes on with the reply", replied.at(-1).text);
  check((await page.locator(".secret").count()) === 0 && !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.OTHER_TOKEN, "the card's gone, and nothing's kept");

  const projectRow = page.locator(".tree .row.depth-0").first();
  await projectRow.hover();
  await projectRow.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Settings…/ }).click();
  await page.locator(".env-vars").waitFor();
  check((await page.locator(".env-vars li").allInnerTexts()).map((t) => t.trim()).join() === "DEMO_TOKEN", "the project's settings list it by name");
  await shot("light-env-settings");
  await page.click('button[aria-label="Remove DEMO_TOKEN"]');
  await until(async () => (await page.locator(".env-vars").count()) === 0);
  check(!JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.DEMO_TOKEN, "and Remove takes it away");
  await page.keyboard.press("Escape");
  await until(async () => (await page.locator(".page.settings").count()) === 0);

  // ---- ask_user_text: the reply ends, and the worktree says what the chat waits for
  await send('/tool ask_user_text {"awaiting":"Review the plan"}');
  await replyDone(A);
  const last = saved(A).messages.at(-1);
  check(last.parts.some((p) => p.type === "tool-ask_user_text") && !last.parts.some((p) => p.type === "text"), "the reply ends with it: nothing comes after", last.parts.map((p) => p.type));
  check((await page.locator(".tool-call-title", { hasText: "Waiting for you: Review the plan" }).count()) === 1, "the chat shows what it waits for");
  check((await until(() => waitingText("feature"))) === "Review the plan · Plan the API", "and so does the worktree's dot", await waitingText("feature"));

  await open("Fix the tests");
  await send('/tool ask_user_text {"awaiting":"Pick a test runner"}');
  await replyDone(B);
  await until(async () => (await waitingIn("feature").getAttribute("aria-label", { timeout: 500 }).catch(() => null)) === "2 chats waiting for you");
  check((await waitingIn("feature").getAttribute("aria-label")) === "2 chats waiting for you", "with two waiting, one dot for both", await waitingIn("feature").getAttribute("aria-label"));
  check((await waitingText("feature")) === "Review the plan · Plan the API\nPick a test runner · Fix the tests", "its tooltip lists each, with its chat", await waitingText("feature"));
  await shot("light-waiting-two");
  await waitingIn("feature").click();
  await until(async () => (await shownTab()) === "Spec Manager", 3000);
  check(
    (await page.locator('.tree .row.selected[data-title="Plan the API"]').count()) === 1 && (await shownTab()) === "Spec Manager",
    "clicking it opens the worktree's own chat",
    await shownTab(),
  );

  await send("Looks good");
  await replyDone(A);
  await until(async () => (await waitingIn("feature").getAttribute("aria-label", { timeout: 500 }).catch(() => null)) === "1 chat waiting for you");
  const left = await waitingText("feature");
  check(left === "Pick a test runner · Fix the tests", "replying to a chat ends its wait", left);
  // The worktree's row is its own chat, always: not the one of its chats that waits.
  await open("Other work");
  await worktree("feature").locator(".row-main").first().click();
  await page.locator('.tree .row.selected[data-title="Plan the API"]').waitFor({ timeout: 3000 }).catch(() => {});
  await until(async () => (await shownTab()) === "Spec Manager", 3000);
  check(
    (await page.locator('.tree .row.selected[data-title="Plan the API"]').count()) === 1 && (await shownTab()) === "Spec Manager",
    "with another of its chats waiting, its row still opens its own chat",
    await shownTab(),
  );

  // Too many words: the agent's told to say it shorter, and nothing waits.
  await worktree("other").locator(".row-main").first().click();
  await page.locator('.tree .row.selected[data-title="Other work"]').waitFor();
  await send('/tool ask_user_text {"awaiting":"Please review the whole plan now"}');
  await replyDone(C);
  check(saved(C).messages.at(-1).text.includes("1 to 4 words") && (await waitingIn("other").count()) === 0, "more than 4 words is sent back to the agent, and nothing waits", saved(C).messages.at(-1).text);

  // A closed chat's wait doesn't count: the agent's, shown, closed with ⌘W (it has no row, nor its menu). Real key presses reach
  // the app's shortcuts (before-input-event); Playwright's don't, so it's pressed the way Electron does.
  await worktree("feature").locator(".row-main").first().click();
  await open("Fix the tests");
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["meta"] });
    wc.sendInputEvent({ type: "keyUp", keyCode: "W", modifiers: ["meta"] });
  });
  await until(() => !!saved(B).archivedAt);
  await until(async () => (await waitingIn("feature").count()) === 0);
  check((await waitingIn("feature").count()) === 0, "closing the chat that waits takes it off the worktree's line");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
