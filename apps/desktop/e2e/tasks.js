// Tasks: a worktree's chat starts branches off it (start_branch), each a worktree with an agent of
// its own working there, shown as a row under the task in the sidebar, with chats of its own. The
// task's agent follows them (list_branches, wait_for_branches) and messages them (message_branch);
// the task's Merge branches sends its chat the Merge branches skill, with its branch filled in.
// The column beside the chat ends on a New tab, whose × closes the column.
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
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "tasks");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home"); // new worktrees go in its .void/worktrees
// The task: a worktree where Dispatch makes them, its own (so it can be archived).
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");
const OTHER = path.join(WORK, "demo-other");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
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
// What the Merge branches skill says, as built in, for the task's branch and the repository's main one: sent as a chat's
// messages are, numbered (see isMergeMessage).
const MERGE_MESSAGE =
  "for each branch you manage, merge all the PRs into the task branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
  "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the task branch into main.";
/** A message that's the Merge branches skill's, numbered as every message is. */
const isMergeMessage = (text) => typeof text === "string" && /^\[text \d+\] /.test(text) && text.replace(/^\[text \d+\] /, "") === MERGE_MESSAGE;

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
  const state = () => page.evaluate(() => window.api.getState());
  /** A row by its name: a task's (its worktree's) is its chat's, an agent's on a branch its chat's too. */
  const worktree = (label) => page.locator(".row", { has: page.locator(`.row-main .label:text-is("${label}")`) });
  const rowLabels = () => page.locator(".row.depth-1 .label").allInnerTexts();
  /** The sidebar row that opens the chat titled `title` (a task's row opens its first chat). */
  const chatRow = (title) => page.locator(`.tree .row[data-title="${title}"]`);
  const showChat = async (title) => {
    await chatRow(title).locator(".row-main").click();
    await page.locator(`.tree .row.selected[data-title="${title}"]`).waitFor();
  };
  const shownChat = () => page.locator(".tree .row.selected[data-title]").getAttribute("data-title", { timeout: 2000 }).catch(() => null);
  const selectedRow = () => page.locator(".row:is(.depth-1, .depth-2, .depth-3).selected .label").innerText();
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
  await worktree("Plan the work").locator(".row-main").click();
  await showChat("Plan the work");
  let message = await ask(T, "/system");
  check(message.text.includes("This chat is a task, and you lead it") && message.text.includes("start_branch"), "a worktree's chat is a task: its agent leads it, told of start_branch", message.text.slice(-700));
  check(
    message.text.includes("its work goes to subagents by default") && message.text.includes("(dispatch://chat/…)"),
    "its work goes to subagents by default, and it links them as start_branch and list_branches give them",
    message.text.slice(-1400),
  );

  // ---- start_branch: a worktree off the task's last commit, with a chat whose agent works there
  message = await ask(T, tool("start_branch", { title: "Add the page", prompt: "Write the page" }));
  const started = outputOf(message, "start_branch");
  check(/^add-the-page-[0-9a-f]{4}$/.test(started?.branch ?? ""), "start_branch names the branch after its title", started);
  const BRANCH = started?.worktree ?? "";
  const branch = started?.branch ?? "";
  check((await page.locator(".tool-call-title:visible", { hasText: "Branch: Add the page" }).count()) === 1, "the task's chat shows the call as the branch it started");
  check(fs.existsSync(BRANCH) && git(BRANCH, "rev-parse", "HEAD") === git(TASK, "rev-parse", "HEAD"), "its worktree starts at the task's last commit", BRANCH);
  check(BRANCH === path.join(HOME, ".void", "worktrees", "demo", branch), "in the worktrees folder, under its repository's name", BRANCH);
  check(git(BRANCH, "branch", "--show-current") === branch && git(TASK, "branch", "--show-current") === "task", "on a branch of its own; the task stays on its");
  check(fs.existsSync(path.join(BRANCH, "deps/lib.js")), "with the task's ignored files (its dependencies) copied");
  check(layout().branches?.[BRANCH] === TASK, "the app remembers whose branch it is", layout().branches);
  const branchChat = savedThreads().find((t) => t.worktreePath === BRANCH);
  check(branchChat?.title === "Add the page" && branchChat?.messages[0]?.text === "[text 1] Write the page", "its chat is named after the title, and starts with the prompt", branchChat);
  check(started?.link === `[Add the page](dispatch://chat/${branchChat?.id})`, "start_branch gives its chat's link, for what the agent tells the user of it", started);
  const B = { id: branchChat?.id };
  const answered = await until(() => {
    const reply = saved(B).messages[1];
    return reply?.role === "assistant" && reply.text.includes("> Write the page") && saved(B).messages.length === 2;
  }, 20000);
  check(answered, "its agent replies to the prompt, once", saved(B).messages.map((m) => [m.role, m.text.slice(0, 60)]));
  const s = await state();
  check(s.projects[0].worktrees.find((w) => w.path === BRANCH)?.task === TASK, "the state marks the worktree the task's branch");

  // ---- the branch: its agent's row under its task in the sidebar; the task's row stands for its chat, and there are no tabs
  await page.reload();
  await page.waitForSelector(".sidebar");
  await worktree("Plan the work").locator(".row-main").click();
  await until(async () => (await shownChat()) === "Plan the work");
  check(
    (await shownChat()) === "Plan the work" && (await page.locator(".main-header .chat-tab").count()) === 0 && (await page.locator(".messages .message", { hasText: "Plan the work" }).count()) > 0,
    "the task's row opens its chat, with no tabs over it",
    await shownChat(),
  );
  const rows = await page.locator(".row:is(.depth-1, .depth-2, .depth-3)").evaluateAll((els) =>
    // Its icon; or, while something's going on there, what's going on, in its place; or its place, kept empty.
    els.map((el) => {
      const first = el.querySelector(".row-main").firstElementChild;
      const icon = first.matches(".row-dot") ? (first.childElementCount ? "activity" : "none") : first.getAttribute("class").match(/lucide-([a-z-]+)/)[1];
      return `${"  ".repeat(Number(el.className.match(/depth-(\d)/)[1]) - 1)}${icon} ${el.querySelector(".label").textContent}`;
    }),
  );
  check(
    rows.length === 3 && rows[0] === "none Other work" && rows[1] === "none Plan the work" && ["  bot Add the page", "  activity Add the page"].includes(rows[2]),
    "the sidebar: each task named for its chat, no chat's icon; the task's agent, on its branch, a row under it, named for its chat, a robot in its icon's place",
    rows,
  );
  const lineUp = await page.evaluate(
    ([task, agent]) => {
      const row = (label) => [...document.querySelectorAll(".row")].find((r) => r.querySelector(".row-main .label")?.textContent === label);
      const left = (el) => Math.round(el.getBoundingClientRect().left);
      return {
        taskName: left(row(task).querySelector(".label")),
        // Its icon, or what's going on there in its place.
        agentIcon: left(row(agent).querySelector(".row-main > svg, .row-main > .row-dot")),
      };
    },
    ["Plan the work", "Add the page"],
  );
  check(lineUp.agentIcon === lineUp.taskName, "indented: the agent's icon under the task's name", lineUp);
  check((await selectedRow()) === "Plan the work", "the task's row is the selected one");
  await shot("branch-row");

  // ---- the agent's row (its branch's) opens its chat, with its reply, and no tabs, and is the selected one
  await worktree("Add the page").locator(".row-main").click();
  await page.locator(".reply:visible", { hasText: "Write the page" }).first().waitFor({ timeout: 8000 });
  await until(async () => (await selectedRow()) === "Add the page");
  check((await selectedRow()) === "Add the page", "clicking the agent's row opens its chat, on its branch, and selects the row", await selectedRow());
  check(
    (await page.locator(".main-header .chat-tab").count()) === 0 && (await page.locator('.main-header button[aria-label="New chat"]').count()) === 0,
    "a branch's chats have no tabs: they're rows under it",
  );
  await shot("agent-row");
  // A new chat from here: New chat opens the project's Kanban, whose Worktree picker puts it in the branch.
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.locator(".kanban .new-chat textarea").waitFor();
  check((await page.locator('button[aria-label="Worktree"]').innerText()).trim() === "New worktree", "New chat from a branch: the project's Kanban, to start a task in a new worktree");
  await page.locator('button[aria-label="Worktree"]').click();
  const options = await page.getByRole("option").allInnerTexts();
  check(JSON.stringify(options.map((o) => o.trim())) === JSON.stringify(["other", "task", branch, "New worktree"]), "a new chat can go in a task or a branch, each branch after its task", options);
  await page.getByRole("option", { name: branch, exact: true }).click();
  await page.locator(".new-chat:not(.docked) textarea").waitFor();
  check((await page.locator('button[aria-label="Worktree"]').innerText()).trim() === branch, "the branch picked there: the new chat's in the branch");
  await page.fill(".new-chat textarea", "A side question");
  await page.press(".new-chat textarea", "Enter");
  const side = await until(() => savedThreads().find((t) => t.messages[0]?.text === "[text 1] A side question"));
  check(side?.worktreePath === BRANCH, "and saved there", side?.worktreePath);
  await until(async () => saved(side).messages.length === 2 && !(await replying(side.id)), 20000);
  // Another agent's row under the branch; closed from its menu (a tab's), so the task messages its branch's own chat.
  const sideRow = page.locator(".row.depth-3", { has: page.locator(".label", { hasText: "A side question" }) });
  await sideRow.waitFor({ timeout: 5000 });
  await sideRow.click({ button: "right" });
  const sideMenu = (await page.getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  check(
    sideMenu.length === 5 &&
      sideMenu[0] === "Rename R" &&
      sideMenu[1] === "Copy worktree name W" &&
      ["Mark as read U", "Mark as unread U"].includes(sideMenu[2]) &&
      sideMenu[3] === "Close C" &&
      sideMenu[4] === "Delete… D",
    "another chat's row under the branch has a tab's menu: Rename, Copy worktree name, Mark as read (or unread), Close, Delete…",
    sideMenu,
  );
  await page.getByRole("menuitem", { name: "Close" }).click();
  await until(() => !!saved(side).archivedAt);
  await sideRow.waitFor({ state: "detached", timeout: 5000 });
  await worktree("Plan the work").locator(".row-main").click();
  await showChat("Plan the work");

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
      listed[0].uncommitted === 0 &&
      listed[0].link === started?.link,
    "list_branches: the branch, done, with its last reply and its chat's link",
    listed,
  );

  // ---- a reply that links the branch's chat: a link with the sidebar's icon for it, which opens the chat
  await ask(T, `It's in ${started?.link}, and [a page](https://example.com) isn't`);
  const chatLink = page.locator(".messages:not([hidden]) .reply .chat-link").last();
  const linked = await chatLink.evaluate((el) => ({ text: el.textContent, icon: el.querySelector("svg.lucide-bot") !== null, link: el.classList.contains("link"), web: el.closest(".reply").querySelector('a.link[href="https://example.com"]') !== null }));
  await chatLink.click();
  const opened = await until(async () => (await shownChat()) === "Add the page", 5000);
  check(
    linked.text === "Add the page" && linked.icon && linked.link && linked.web && opened === true,
    "a reply's link to the branch's chat shows as a link, the Bot icon before its title (a web link beside it as ever); clicked, it opens that chat",
    { linked, shown: await shownChat() },
  );
  await worktree("Plan the work").locator(".row-main").click();
  await showChat("Plan the work");

  // ---- message_branch, then wait_for_branches until it's done; meanwhile, under the task's chat, its branch's agent running
  const asking = ask(T, `${tool("message_branch", { branch, message: "Also add a footer" })}\n${tool("wait_for_branches", { timeout_seconds: 60 })}`, 60000);
  const running = await page.locator(".messages .agents-running", { hasText: "1 subagent running" }).waitFor({ timeout: 20000 }).then(() => true, () => false);
  message = await asking;
  await until(async () => (await page.locator(".messages .agents-running").count()) === 0, 3000);
  check(running && (await page.locator(".messages .agents-running").count()) === 0, "while its branch's agent works, the task's chat says 1 subagent running at its bottom; once it's done, nothing");
  check(outputOf(message, "message_branch")?.sent === true, "message_branch sends the branch's agent a message");
  let waited = outputOf(message, "wait_for_branches");
  check(
    waited?.timedOut === false && waited.branches[0]?.state === "done" && waited.branches[0].lastReply.includes("> Also add a footer"),
    "wait_for_branches waits for its reply to it",
    waited,
  );
  const did = await page.locator(".tool-group-title:visible").last().innerText();
  check(did === "Ran tools", "its calls to its branches show as one line, Ran tools", did);
  const roles = saved(B).messages.map((m) => `${m.role}:${m.text.split("\n")[0].slice(0, 30)}`);
  check(saved(B).messages.length === 4 && /^\[text \d+\] Also add a footer$/.test(saved(B).messages[2].text) && saved(B).messages[3].role === "assistant", "the branch's chat has the message and its reply", roles);

  // ---- a branch whose reply fails shows so, and isn't waited on
  message = await ask(T, `${tool("message_branch", { branch, message: "fail" })}\n${tool("wait_for_branches", { timeout_seconds: 60 })}`, 60000);
  waited = outputOf(message, "wait_for_branches");
  check(waited?.timedOut === false && waited.branches[0]?.state === "failed", "a branch's failed reply: failed, not working", waited);
  // Messaged again, it goes on.
  message = await ask(T, `${tool("message_branch", { branch, message: "Try again" })}\n${tool("wait_for_branches", { timeout_seconds: 60 })}`, 60000);
  waited = outputOf(message, "wait_for_branches");
  check(waited?.branches[0]?.state === "done" && waited.branches[0].lastReply.includes("> Try again"), "messaged again, it replies and is done", waited);

  // ---- a branch's agent can't start branches of its own
  await worktree("Add the page").locator(".row-main").click();
  await until(async () => (await selectedRow()) === "Add the page");
  message = await ask(B, "/system");
  check(!message.text.includes("This chat is a task") && !message.text.includes("start_branch"), "a branch's chat isn't told of start_branch", message.text.slice(-400));

  // ---- Merge branches: once the branch has work the task hasn't, the task's next step
  // Until then, the task's commit is its own though its branch has it too: its next step is its PR.
  const kindOf = () => worktree("Plan the work").locator(".pr-action").getAttribute("data-kind", { timeout: 500 }).catch(() => null);
  await until(async () => (await kindOf()) === "create", 12000);
  check((await kindOf()) === "create", "the task's own commits aren't taken for merged because its branch has them: Create PR", await kindOf());
  fs.writeFileSync(path.join(BRANCH, "page.html"), "<h1>Page</h1>\n");
  git(BRANCH, "add", ".");
  git(BRANCH, "commit", "-qm", "Add the page");
  const next = worktree("Plan the work").locator('.pr-action[data-kind="branches"]');
  await next.waitFor({ timeout: 15000 });
  check((await next.getAttribute("aria-label")) === "Merge 1 branch", "the task's row shows Merge branches as what's next", await next.getAttribute("aria-label"));
  const turned = await next.locator("svg").evaluate((svg) => ({ cls: svg.getAttribute("class"), transform: getComputedStyle(svg).transform }));
  const [a, b] = (turned.transform.match(/matrix\(([^)]+)\)/)?.[1] ?? "").split(",").map(Number);
  check(turned.cls.includes("lucide-merge") && Math.abs(a) < 1e-6 && Math.abs(b - 1) < 1e-6, "its icon: lucide's merge, turned to head right", turned);
  check((await worktree("Add the page").locator(".pr-action").count()) === 0, "the branch's row has no next step of its own: its work goes into its task");
  await worktree("Plan the work").hover();
  const buttons = await worktree("Plan the work").locator(".row-buttons > button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(JSON.stringify(buttons) === JSON.stringify(["More"]), "the row has no button that merges by itself", buttons);
  // In the sidebar, it only goes there: the task, with the suggestion over the input box (not its changes: it has none).
  await page.mouse.move(700, 400);
  await worktree("Plan the work").locator(".row-main").click();
  await showChat("Plan the work");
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
  // The suggestion's the task's in its branch too.
  await worktree("Add the page").locator(".row-main").click();
  await until(async () => (await selectedRow()) === "Add the page");
  await suggestion.waitFor({ timeout: 5000 }).catch(() => {});
  check(await suggestion.isVisible(), "in the branch, the suggestion is its task's");
  await worktree("Plan the work").locator(".row-main").click();
  await showChat("Plan the work");
  // The task's menu has it too.
  await worktree("Plan the work").click({ button: "right" });
  const menu = await page.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  check(menu[0]?.startsWith("Merge branches"), "the task's menu: Merge branches first", menu);
  // The suggestion sends the skill to the task's chat.
  await suggestion.click();
  const merged = await until(() => savedThreads().find((t) => t.worktreePath === TASK && t.messages.some((m) => m.role === "user" && isMergeMessage(m.text))), 10000);
  check(!!merged, "Merge branches asks the task's chat to merge its branches, review, and open the task's PR", savedThreads().filter((t) => t.worktreePath === TASK).map((t) => t.messages.at(-1)?.text));
  const sent = merged?.messages.find((m) => isMergeMessage(m.text));
  check(sent && !sent.parts?.some((p) => p.type === "file"), "as the message itself, with nothing attached", sent?.parts);
  check((await shownChat()) === merged?.title, "in the task's chat shown", await shownChat());
  if (merged) await until(async () => merged && saved(merged).messages.at(-1).role === "assistant" && !(await replying(merged.id)), 20000);
  const skills = await page.evaluate(() => window.api.skills());
  const skill = skills.find((s) => s.id === "merge-worktrees");
  check(skill?.name === "Merge branches" && skill.content.includes("merge all the PRs into the {branch} branch") && skill.content.includes("into {base}."), "it's the Merge branches skill, with the branches filled in", skill);
  // Once the task has its branch's work, the next step is its pull request.
  git(TASK, "merge", "-q", "--no-edit", branch);
  await page.locator('.composer-suggestion .pr-suggestion[data-kind="create"]').waitFor({ timeout: 15000 });
  check((await worktree("Plan the work").locator(".pr-action").getAttribute("data-kind")) === "create", "merged in, the task's next step is Create PR");

  // ---- the column beside the chat ends on a New tab, whose × closes the column
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  if ((await page.locator(".side .side-tab", { hasText: "Changes" }).count()) === 0) await page.locator(".side-new-option", { hasText: "Changes" }).click();
  // A tab's × shows while it's hovered.
  await page.locator(".side .side-tab", { hasText: "Changes" }).hover();
  await page.locator('.side button[aria-label="Close Changes"]').click();
  await sleep(200);
  check(await page.locator(".side").isVisible(), "closing its last tab leaves the column open");
  check(JSON.stringify(await page.locator(".side .side-tab").allInnerTexts()) === JSON.stringify(["New tab"]), "on a New tab", await page.locator(".side .side-tab").allInnerTexts());
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 1, "which has an ×");
  await page.locator('.side button[aria-label="New tab"]').click();
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 2, "with another beside it, both have one");
  await page.locator(".side .side-tab").first().hover();
  await page.locator('.side button[aria-label="Close New tab"]').first().click();
  check((await page.locator(".side .side-tab").count()) === 1 && (await page.locator(".side").isVisible()), "closing one leaves the other, in the column");
  await shot("lone-new-tab");
  await page.locator(".side .side-tab").hover();
  await page.locator('.side button[aria-label="Close New tab"]').click();
  await page.locator(".side").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check((await page.locator(".side").count()) === 0, "the last New tab's × closes the column");

  // ---- Mark as unread, from a row's menu: the row's blue dot at once, though it's the chat shown, and still once another
  // chat's shown, until Mark as read or the chat's opened again
  await worktree("Plan the work").locator(".row-main").click();
  await until(async () => (await shownChat()) === "Plan the work");
  const taskRow = worktree("Plan the work");
  const menuOf = async (row) => {
    await row.click({ button: "right" });
    return (await page.getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  };
  const taskUnread = () => savedThreads().some((t) => t.worktreePath === TASK && t.unread === true);
  const dot = () => taskRow.locator(".row-main .activity.unread").count();
  const readMenu = await menuOf(taskRow);
  await page.getByRole("menuitem", { name: "Mark as unread" }).click();
  const markedUnread = await until(taskUnread, 5000);
  const dotWhileShown = await until(async () => (await dot()) === 1, 5000);
  await shot("unread-shown");
  await worktree("Other work").locator(".row-main").click();
  await until(async () => (await shownChat()) === "Other work");
  const dotAway = await until(async () => (await dot()) === 1, 5000);
  const unreadMenu = await menuOf(taskRow);
  await page.getByRole("menuitem", { name: "Mark as read" }).click();
  const readAgain = await until(async () => !taskUnread() && (await dot()) === 0, 5000);
  await menuOf(taskRow);
  await page.getByRole("menuitem", { name: "Mark as unread" }).click();
  await until(taskUnread, 5000);
  await taskRow.locator(".row-main").click();
  const openedReads = await until(async () => !taskUnread() && (await dot()) === 0, 5000);
  check(
    readMenu.includes("Mark as unread U") && markedUnread && dotWhileShown && dotAway && unreadMenu.includes("Mark as read U") && readAgain && openedReads,
    "a row's menu: Mark as unread, its blue dot at once, the chat shown or not; Mark as read, or opening it, takes it away",
    { readMenu, markedUnread, dotWhileShown, dotAway, unreadMenu, readAgain, openedReads },
  );

  // ---- archiving a task archives its branches; restoring it brings them back
  await worktree("Plan the work").click({ button: "right" });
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
