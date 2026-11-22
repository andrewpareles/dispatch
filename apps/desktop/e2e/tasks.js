// Tasks: a worktree's chat starts branches off it (start_branch), each a worktree with an agent of
// its own working there, shown as a tab beside the task's chats, not as a row in the sidebar. The
// task's agent follows them (list_branches, wait_for_branches) and messages them (message_branch);
// the task's Merge branches sends its chat the Merge branches skill, with its branch filled in.
// The column beside the chat keeps a lone New tab, with no ×.
// The mock model calls a tool for "/tool <name> <json>" and answers "/system" with its system prompt.
// Usage: node e2e/tasks.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "efficient-worktrees-e2e");
const WORK = path.join(TMP, "tasks");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const TASK = path.join(WORK, "demo-task");
const OTHER = path.join(WORK, "demo-other");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(REPO, ".gitignore"), "deps/\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "other", OTHER);
git(REPO, "worktree", "add", "-qb", "task", TASK);
// The task has a commit of its own, and ignored files a branch should have too.
fs.writeFileSync(path.join(TASK, "plan.md"), "# Plan\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Plan");
fs.mkdirSync(path.join(TASK, "deps"));
fs.writeFileSync(path.join(TASK, "deps/lib.js"), "module.exports = 1;\n");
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
    model: "claude-sonnet-5-5",
    messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }, { id: `r-${id}`, role: "assistant", text: "Sure.", createdAt: at }],
  };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(thread));
  return thread;
};
const T = chat("aaaaaaaa-0000-4000-8000-000000000001", "Plan the work", TASK, 30);
chat("bbbbbbbb-0000-4000-8000-000000000002", "Other work", OTHER, 20);
const threadFiles = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json"));
const savedThreads = () => threadFiles().map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const saved = (t) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8"));
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));
// What the Merge branches skill says, as built in, for the task's branch and the repository's main one.
const MERGE_MESSAGE =
  "for each branch you manage, merge all the PRs into the task branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
  "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the task branch into main.";

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA },
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const page = await app.firstWindow();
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
  const state = () => page.evaluate(() => window.api.getState());
  const worktree = (label) => page.locator(".group:not(:has(.group))", { has: page.locator(`.row-main .label:text-is("${label}")`) });
  const rowLabels = () => page.locator(".row.depth-1 .label").allInnerTexts();
  const tab = (title) => page.locator(".main-header .chat-tab", { hasText: title });
  const showTab = async (title) => {
    await tab(title).locator(".chat-tab-main").click();
    await page.locator(".main-header .chat-tab.selected", { hasText: title }).waitFor();
  };
  const selectedTab = () => page.locator(".main-header .chat-tab.selected .label").innerText();
  const selectedRow = () => page.locator(".row.depth-1.selected .label").innerText();
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** Sends `text` in the open chat `t` and waits for its reply: the message saved, and its block. */
  const ask = async (t, text, ms = 20000) => {
    const before = saved(t).messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    const done = await until(async () => saved(t).messages.length >= before + 2 && saved(t).messages.at(-1).role === "assistant" && !(await replying(t.id)), ms);
    if (!done) throw new Error(`No reply to ${text.slice(0, 80)}`);
    await page.waitForTimeout(200);
    return saved(t).messages.at(-1);
  };
  const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  const outputOf = (message, name) => message.parts?.find((p) => p.type === `tool-${name}` || (p.type === "dynamic-tool" && p.toolName === name))?.output;

  // ---- a task's chat is told it can start branches
  await worktree("task").locator(".row-main").click();
  await showTab("Plan the work");
  let message = await ask(T, "/system");
  check(message.text.includes("This chat is a task.") && message.text.includes("start_branch"), "a worktree's chat is a task: its agent is told of start_branch", message.text.slice(-700));

  // ---- start_branch: a worktree off the task's last commit, with a chat whose agent works there
  message = await ask(T, tool("start_branch", { title: "Add the page", prompt: "Write the page" }));
  const started = outputOf(message, "start_branch");
  check(/^add-the-page-[0-9a-f]{4}$/.test(started?.branch ?? ""), "start_branch names the branch after its title", started);
  const BRANCH = started?.worktree ?? "";
  const branch = started?.branch ?? "";
  check((await page.locator(".tool-call-title:visible", { hasText: "Branch: Add the page" }).count()) === 1, "the task's chat shows the call as the branch it started");
  check(fs.existsSync(BRANCH) && git(BRANCH, "rev-parse", "HEAD") === git(TASK, "rev-parse", "HEAD"), "its worktree starts at the task's last commit", BRANCH);
  check(git(BRANCH, "branch", "--show-current") === branch && git(TASK, "branch", "--show-current") === "task", "on a branch of its own; the task stays on its");
  check(fs.existsSync(path.join(BRANCH, "deps/lib.js")), "with the task's ignored files (its dependencies) copied");
  check(layout().branches?.[BRANCH] === TASK, "the app remembers whose branch it is", layout().branches);
  const branchChat = savedThreads().find((t) => t.worktreePath === BRANCH);
  check(branchChat?.title === "Add the page" && branchChat?.messages[0]?.text === "Write the page", "its chat is named after the title, and starts with the prompt", branchChat);
  const B = { id: branchChat?.id };
  const answered = await until(() => {
    const reply = saved(B).messages[1];
    return reply?.role === "assistant" && reply.text.includes("> Write the page") && saved(B).messages.length === 2;
  }, 20000);
  check(answered, "its agent replies to the prompt, once", saved(B).messages.map((m) => [m.role, m.text.slice(0, 60)]));
  const s = await state();
  check(s.projects[0].worktrees.find((w) => w.path === BRANCH)?.task === TASK, "the state marks the worktree the task's branch");

  // ---- opened with none of its tabs shown yet, a task shows its own chat, though its branch's replied later
  await page.reload();
  await page.waitForSelector(".sidebar");
  await worktree("task").locator(".row-main").click();
  await until(async () => (await page.locator(".main-header .chat-tab.selected .label").count()) === 1 && (await tab("Add the page").count()) === 1);
  check(saved(B).updatedAt > saved(T).updatedAt && (await selectedTab()) === "Plan the work", "opening the task shows its own chat, not its branch's newer one", await selectedTab());

  // ---- it's a tab beside the task's chats, with a branch's icon; the sidebar lists only the task
  await tab("Add the page").waitFor();
  const strip = await page.locator(".main-header .chat-tab .label").allInnerTexts();
  check(JSON.stringify(strip) === JSON.stringify(["Plan the work", "Add the page"]), "the branch's chat is a tab after the task's", strip);
  check((await tab("Add the page").locator(".tab-branch").count()) === 1 && (await tab("Plan the work").locator(".tab-branch").count()) === 0, "with a branch's icon; the task's own has none");
  check(await tab("Add the page").locator(`.tab-branch[aria-label="On ${branch}"]`).count() === 1, "naming its branch");
  check(JSON.stringify(await rowLabels()) === JSON.stringify(["other", "task"]), "the sidebar lists the task, not its branch", await rowLabels());
  check((await selectedTab()) === "Plan the work", "the task's chat stays shown");
  await shot("branch-tab");

  // ---- its tab: its agent's reply; the task's row stays selected
  await showTab("Add the page");
  await page.locator(".reply:visible", { hasText: "Write the page" }).first().waitFor({ timeout: 8000 });
  check((await selectedRow()) === "task", "on the branch's tab, the task's row is the selected one");
  // A new chat from here is the task's.
  await page.locator('.main-header button[aria-label="New chat"]').click();
  await page.locator(".new-chat textarea").waitFor();
  await page.locator('button[aria-label="Worktree"]').click();
  const options = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  check(JSON.stringify(options.map((o) => o.trim())) === JSON.stringify(["other", "task", "New worktree"]), "a new chat can go in a task, not a branch", options);
  check((await page.locator('button[aria-label="Worktree"]').innerText()).trim() === "task", "+ on a branch's tab: the new chat's in the task");
  await page.fill(".new-chat textarea", "A side question");
  await page.press(".new-chat textarea", "Enter");
  const side = await until(() => savedThreads().find((t) => t.messages[0]?.text === "A side question"));
  check(side?.worktreePath === TASK, "and saved there", side?.worktreePath);
  await until(async () => saved(side).messages.length === 2 && !(await replying(side.id)), 20000);
  await showTab("Plan the work");

  // ---- list_branches: each branch's state, last reply, commits and uncommitted files
  message = await ask(T, tool("list_branches", {}));
  let listed = outputOf(message, "list_branches")?.branches ?? [];
  check(
    listed.length === 1 &&
      listed[0].branch === branch &&
      listed[0].worktree === BRANCH &&
      listed[0].chat === "Add the page" &&
      listed[0].state === "done" &&
      listed[0].lastReply.includes("> Write the page") &&
      listed[0].commitsAhead === 0 &&
      listed[0].uncommitted === 0,
    "list_branches: the branch, done, with its last reply",
    listed,
  );

  // ---- message_branch, then wait_for_branches until it's done
  message = await ask(T, `${tool("message_branch", { branch, message: "Also add a footer" })}\n${tool("wait_for_branches", { timeout_seconds: 60 })}`, 60000);
  check(outputOf(message, "message_branch")?.sent === true, "message_branch sends the branch's agent a message");
  let waited = outputOf(message, "wait_for_branches");
  check(
    waited?.timedOut === false && waited.branches[0]?.state === "done" && waited.branches[0].lastReply.includes("> Also add a footer"),
    "wait_for_branches waits for its reply to it",
    waited,
  );
  const did = await page.locator(".tool-group-title:visible").last().innerText();
  check(did === "Messaged a branch, waited for the branches", "and says what its calls to its branches did", did);
  const roles = saved(B).messages.map((m) => `${m.role}:${m.text.split("\n")[0].slice(0, 30)}`);
  check(saved(B).messages.length === 4 && saved(B).messages[2].text === "Also add a footer" && saved(B).messages[3].role === "assistant", "the branch's chat has the message and its reply", roles);

  // ---- a branch whose reply fails shows so, and isn't waited on
  message = await ask(T, `${tool("message_branch", { branch, message: "fail" })}\n${tool("wait_for_branches", { timeout_seconds: 60 })}`, 60000);
  waited = outputOf(message, "wait_for_branches");
  check(waited?.timedOut === false && waited.branches[0]?.state === "failed", "a branch's failed reply: failed, not working", waited);
  // Messaged again, it goes on.
  message = await ask(T, `${tool("message_branch", { branch, message: "Try again" })}\n${tool("wait_for_branches", { timeout_seconds: 60 })}`, 60000);
  waited = outputOf(message, "wait_for_branches");
  check(waited?.branches[0]?.state === "done" && waited.branches[0].lastReply.includes("> Try again"), "messaged again, it replies and is done", waited);

  // ---- a branch's agent can't start branches of its own
  await showTab("Add the page");
  message = await ask(B, "/system");
  check(!message.text.includes("This chat is a task.") && !message.text.includes("start_branch"), "a branch's chat isn't told of start_branch", message.text.slice(-400));

  // ---- Merge branches: once the branch has work the task hasn't, the task's next step
  // Until then, the task's commit is its own though its branch has it too: its next step is its PR.
  const kindOf = () => worktree("task").locator(".pr-action").getAttribute("data-kind", { timeout: 500 }).catch(() => null);
  await until(async () => (await kindOf()) === "create", 12000);
  check((await kindOf()) === "create", "the task's own commits aren't taken for merged because its branch has them: Create PR", await kindOf());
  fs.writeFileSync(path.join(BRANCH, "page.html"), "<h1>Page</h1>\n");
  git(BRANCH, "add", ".");
  git(BRANCH, "commit", "-qm", "Add the page");
  const next = worktree("task").locator('.pr-action[data-kind="branches"]');
  await next.waitFor({ timeout: 15000 });
  check((await next.getAttribute("aria-label")) === "Merge 1 branch", "the task's row shows Merge branches as what's next", await next.getAttribute("aria-label"));
  const turned = await next.locator("svg").evaluate((svg) => ({ cls: svg.getAttribute("class"), transform: getComputedStyle(svg).transform }));
  const [a, b] = (turned.transform.match(/matrix\(([^)]+)\)/)?.[1] ?? "").split(",").map(Number);
  check(turned.cls.includes("lucide-merge") && Math.abs(a) < 1e-6 && Math.abs(b - 1) < 1e-6, "its icon: lucide's merge, turned to head right", turned);
  await worktree("task").locator(".row").hover();
  const buttons = await worktree("task").locator(".row-buttons > button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(JSON.stringify(buttons) === JSON.stringify(["More"]), "the row has no button that merges by itself", buttons);
  // In the sidebar, it only goes there: the task, with the suggestion over the input box (not its changes: it has none).
  await page.mouse.move(700, 400);
  await showTab("Plan the work");
  const messagesBefore = savedThreads().reduce((n, t) => n + t.messages.length, 0);
  const sideBefore = await page.locator(".side .side-tab").allInnerTexts();
  await next.click();
  const suggestion = page.locator('.composer-suggestion .pr-suggestion[data-kind="branches"]');
  await suggestion.waitFor({ timeout: 8000 });
  await sleep(500);
  check(savedThreads().reduce((n, t) => n + t.messages.length, 0) === messagesBefore, "clicking it sends nothing");
  check((await suggestion.innerText()).trim() === "Merge 1 branch", "suggested over the input box: Merge 1 branch", await suggestion.innerText());
  const sideAfter = await page.locator(".side .side-tab").allInnerTexts();
  check(JSON.stringify(sideAfter) === JSON.stringify(sideBefore) && !sideAfter.some((t) => t.trim() === "Changes"), "and no Changes tab beside it", { sideBefore, sideAfter });
  await shot("merge-suggestion");
  // The suggestion's the task's on its branch's tab too.
  await showTab("Add the page");
  await suggestion.waitFor({ timeout: 5000 }).catch(() => {});
  check(await suggestion.isVisible(), "on the branch's tab, the suggestion is the task's");
  await showTab("Plan the work");
  // The task's menu has it too.
  await worktree("task").locator(".row").click({ button: "right" });
  const menu = await page.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  check(menu[0]?.startsWith("Merge branches"), "the task's menu: Merge branches first", menu);
  // The suggestion sends the skill to the task's chat.
  await suggestion.click();
  const merged = await until(() => savedThreads().find((t) => t.worktreePath === TASK && t.messages.some((m) => m.role === "user" && m.text === MERGE_MESSAGE)), 10000);
  check(!!merged, "Merge branches asks the task's chat to merge its branches, review, and open the task's PR", savedThreads().filter((t) => t.worktreePath === TASK).map((t) => t.messages.at(-1)?.text));
  const sent = merged?.messages.find((m) => m.text === MERGE_MESSAGE);
  check(sent && !sent.parts?.some((p) => p.type === "file"), "as the message itself, with nothing attached", sent?.parts);
  check((await selectedTab()) === merged?.title, "in the task's chat shown", await selectedTab());
  if (merged) await until(async () => merged && saved(merged).messages.at(-1).role === "assistant" && !(await replying(merged.id)), 20000);
  const skills = await page.evaluate(() => window.api.skills());
  const skill = skills.find((s) => s.id === "merge-worktrees");
  check(skill?.name === "Merge branches" && skill.content.includes("merge all the PRs into the {branch} branch") && skill.content.includes("into {base}."), "it's the Merge branches skill, with the branches filled in", skill);
  // Once the task has its branch's work, the next step is its pull request.
  git(TASK, "merge", "-q", "--no-edit", branch);
  await page.locator('.composer-suggestion .pr-suggestion[data-kind="create"]').waitFor({ timeout: 15000 });
  check((await worktree("task").locator(".pr-action").getAttribute("data-kind")) === "create", "merged in, the task's next step is Create PR");

  // ---- the column beside the chat keeps a lone New tab, with no ×
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  if ((await page.locator(".side .side-tab", { hasText: "Changes" }).count()) === 0) await page.locator(".side-new-option", { hasText: "Changes" }).click();
  // A tab's × shows while it's hovered.
  await page.locator(".side .side-tab", { hasText: "Changes" }).hover();
  await page.locator('.side button[aria-label="Close Changes"]').click();
  await sleep(200);
  check(await page.locator(".side").isVisible(), "closing its last tab leaves the column open");
  check(JSON.stringify(await page.locator(".side .side-tab").allInnerTexts()) === JSON.stringify(["New tab"]), "on a New tab", await page.locator(".side .side-tab").allInnerTexts());
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 0, "which has no ×");
  await page.locator('.side button[aria-label="New tab"]').click();
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 2, "with another beside it, both have one");
  await page.locator(".side .side-tab").first().hover();
  await page.locator('.side button[aria-label="Close New tab"]').first().click();
  check((await page.locator(".side .side-tab").count()) === 1 && (await page.locator('.side button[aria-label="Close New tab"]').count()) === 0, "closing one leaves the other, with none");
  await shot("lone-new-tab");

  // ---- archiving a task archives its branches; restoring it brings them back
  await worktree("task").locator(".row").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await until(async () => (await rowLabels()).length === 1);
  const archived = (await state()).projects[0];
  check(
    !archived.worktrees.some((w) => w.path === TASK || w.path === BRANCH) && [TASK, BRANCH].every((p) => archived.archived.some((w) => w.path === p)),
    "archiving the task archives its branch with it",
    { worktrees: archived.worktrees.map((w) => w.label), archived: archived.archived.map((w) => w.label) },
  );
  await page.evaluate((task) => window.api.archiveWorktree("p-demo", task, false), TASK);
  await page.evaluate(() => window.api.getState());
  const restored = (await state()).projects[0];
  check(restored.worktrees.find((w) => w.path === BRANCH)?.task === TASK && restored.worktrees.some((w) => w.path === TASK), "restoring it brings its branch back, still its", restored.worktrees.map((w) => w.label));

  // ---- deleting a task leaves its branch, a task of its own
  await page.evaluate((task) => window.api.deleteWorktree("p-demo", task), TASK);
  const afterDelete = (await state()).projects[0];
  const freed = afterDelete.worktrees.find((w) => w.path === BRANCH);
  check(!fs.existsSync(TASK) && !!freed && !freed.task && !(BRANCH in layout().branches), "deleting a task leaves its branch, a task of its own", {
    task: fs.existsSync(TASK),
    freed,
    branches: layout().branches,
  });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
