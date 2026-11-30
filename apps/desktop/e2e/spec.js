// Spec mode, driven through the mock model (--mock-ai) in the built app, hidden: the header's
// Legacy/Spec switch; the chat as the spec, each message "[n] …" an item, and "[pause n]",
// "[resume n]", "[revoke n]", "[add to n] …" and "[response n] …" what's done with one; each item's
// state read from the chat (the agent's item_status, the user's actions), shown as done, paused or
// revoked, and else in the works while a reply's going and as nothing while none is, and a done one
// open again once it's replied about or added to; its line, gray while it's hovered itself, opening
// its words wherever it's clicked; what the agent shows under an item by its number (tell_user,
// dimmed, with no line to reply on; ask_user and wait_for_user after Followup:, with the line to
// reply on right under them), and nothing else of its replies; ⋯ Add more; messages reaching
// a reply while it runs, between its steps; what waits on the user, under the items; the system
// prompt; a new chat started as a spec; and an earlier version's spec, kept apart from its chat, and
// its going on with an item.
// Usage: node e2e/spec.js [shots-prefix]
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
const WORK = path.join(TMP, "spec");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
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

// ---- a scratch repo with a worktree, a chat in it from before (legacy), a key, and asking off
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(MAIN, "src"), path.join(DATA, "threads"), BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Plan the app", createdAt: at, updatedAt: at, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Plan the app", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "Here is a plan.", parts: [{ type: "text", text: "Here is a plan.", state: "done" }], createdAt: at + 1 },
    ],
  }),
);
// And one from an earlier version, which kept a spec's items apart from the chat: one had started (and joined it), one hadn't.
const EARLIER = randomUUID();
const startedItem = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${EARLIER}.json`),
  JSON.stringify({
    // A spec, its own mode (as each chat has).
    id: EARLIER, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Paused before", mode: "spec", createdAt: at - 60_000, updatedAt: at - 60_000, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Paused before", createdAt: at - 60_000, specItem: startedItem },
      // Its agent waits on the user, about it (with no number to say so).
      {
        id: randomUUID(), role: "assistant", text: "", createdAt: at - 59_000,
        parts: [{ type: "tool-wait_for_user", toolCallId: "call-wait", state: "output-available", input: { awaiting: "Pick a name" }, output: { shown: true } }],
      },
    ],
    spec: [
      { id: startedItem, text: "Paused before", createdAt: at - 60_000, state: "paused", started: true },
      { id: randomUUID(), text: "Never started", createdAt: at - 50_000, state: "queued" },
    ],
  }),
);
// And one where an earlier version went on with an item ("Go on with this, from where you stopped: …"), then asked about it.
const RESUMED = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${RESUMED}.json`),
  JSON.stringify({
    id: RESUMED, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Gone on with", mode: "spec", createdAt: at - 40_000, updatedAt: at - 40_000, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Gone on with", createdAt: at - 40_000 },
      { id: randomUUID(), role: "assistant", text: "Nothing to do yet.", parts: [{ type: "text", text: "Nothing to do yet.", state: "done" }], createdAt: at - 39_000 },
      { id: randomUUID(), role: "user", text: "Go on with this, from where you stopped:\n\nGone on with", createdAt: at - 38_000 },
      {
        id: randomUUID(), role: "assistant", text: "", createdAt: at - 37_000,
        parts: [{ type: "tool-ask_user", toolCallId: "call-resumed", state: "output-available", input: { questions: [{ question: "Remove it?", header: "Task", options: [{ label: "Remove both" }, { label: "Leave it" }] }] }, output: { asked: true } }],
      },
    ],
  }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const userTexts = () => saved().messages.filter((m) => m.role === "user").map((m) => m.text);
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8"));
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
const tools = (...calls) => calls.map(([name, input]) => tool(name, input)).join("\n");
const status = (id, state) => ["item_status", { id, status: state }];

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
  await page.waitForSelector(".sidebar");
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  /** The spec as shown: each item's number, words and state. */
  const items = () =>
    page
      .locator(".spec .spec-item")
      .evaluateAll((els) => els.map((el) => `${el.querySelector(".spec-id")?.textContent || "-"} ${el.querySelector(".spec-text").textContent.split("\n")[0].slice(0, 30)} [${el.dataset.state}]`));
  /** Item `n` (a number), or the item with these words. */
  const item = (n) =>
    typeof n === "number"
      ? page.locator(".spec .spec-item", { has: page.locator(`.spec-id:text-is("${n}")`) })
      : page.locator(".spec .spec-item", { has: page.locator(".spec-text", { hasText: n }) });
  const stateOf = (n) => item(n).getAttribute("data-state", { timeout: 2000 }).catch(() => null);
  /** What's under an item's line, in order, by class: what it shows, the line to reply on. */
  const under = (n) => item(n).evaluate((el) => [...el.children].slice(1).map((c) => c.classList[0]));
  /** An item's state as its line shows it: its icon's label, or none. */
  const shownState = (n) => item(n).locator(".spec-state").evaluate((el) => ({ label: el.getAttribute("aria-label"), spin: el.classList.contains("spin") }));
  const add = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);

  // The worktree's row stands for its first chat; the others are rows under it.
  const chatRow = (title) => page.locator(`.tree .row[data-title="${title}"]`);
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await chatRow("Plan the app").locator(".row-main").click();
  await page.locator(".messages .message", { hasText: "Plan the app" }).waitFor();

  // ---- the chat's header's tabs: Chat and Spec at its left (the chat mode), Tests at its right; Chat at first
  const toggle = page.locator(".main-header .main-tab-list");
  const onItem = () => toggle.locator('.main-tab[data-state="active"]').innerText();
  const placed = await page.evaluate(() => {
    const header = document.querySelector(".main-header").getBoundingClientRect();
    const tabs = [...document.querySelectorAll(".main-header .main-tab")].map((t) => ({ text: t.textContent, ...t.getBoundingClientRect().toJSON() }));
    return { tabs: tabs.map((t) => t.text), leftTwo: tabs[1].right < header.left + header.width / 2, testsRight: Math.round(header.right - tabs[2].right) };
  });
  check(
    (await onItem()) === "Chat" && same(placed.tabs, ["Chat", "Spec", "Tests"]) && placed.leftTwo && placed.testsRight <= 12,
    "the chat's header has Chat and Spec tabs at its left, on Chat, and Tests at its right",
    { on: await onItem(), placed },
  );
  await toggle.getByText("Spec", { exact: true }).click();
  await until(() => settingsFile().mode === "spec", 3000);
  await until(async () => (await onItem()) === "Spec", 3000);
  check((await onItem()) === "Spec" && settingsFile().mode === "spec", "Spec switches it, and is remembered", { on: await onItem(), settings: settingsFile() });
  await page.locator(".spec").waitFor({ timeout: 5000 }).catch(() => {});
  const asSpec = { placeholder: await page.locator(".thread-composer textarea").getAttribute("placeholder"), conversation: await page.locator(".messages:not([hidden]) :is(.message, .reply)").count() };
  check(asSpec.placeholder === "Add to the spec" && asSpec.conversation === 0, "the chat shows as a spec over the bar, not as a conversation", asSpec);
  check(same(await items(), ["- Plan the app [done]"]), "what was written before is an item of it, unnumbered, done (it has a reply)", await items());

  // ---- an item: numbered in the chat; what the agent tells the user shows under it, nothing else of its reply
  await add(tools(status(1, "working"), ["tell_user", { id: 1, text: "Should the app use **SQLite** or Postgres?" }], status(1, "done")));
  await until(async () => (await stateOf(1)) === "done", 15000);
  check(userTexts().at(-1).startsWith("[1] /tool item_status"), "the message is the item, numbered: [1] …", userTexts().at(-1).slice(0, 40));
  const told = item(1).locator(".spec-told");
  check(
    (await stateOf(1)) === "done" && (await told.innerText()).includes("Should the app use SQLite or Postgres?") && (await told.locator("strong").innerText()) === "SQLite",
    "the agent's item_status marks it done; what it tells the user about it shows under it, as Markdown",
    { state: await stateOf(1), told: await told.innerText().catch(() => null) },
  );
  const shownText = await page.locator(".messages:not([hidden])").innerText();
  check(!shownText.includes("Tool result") && !shownText.includes("(mock)"), "nothing else of its reply shows", shownText.slice(0, 400));

  // ---- gray where a click opens its words: anywhere on its line (its number, its state), not what's under it
  const line = item(1).locator(".spec-line");
  const gray = () => line.evaluate((el) => getComputedStyle(el).backgroundColor);
  const expanded = () => item(1).locator(".spec-text").getAttribute("aria-expanded");
  await page.mouse.move(0, 0);
  const plain = await gray();
  await told.hover();
  const overNote = { gray: await gray(), buttons: await item(1).locator(".spec-buttons").evaluate((el) => getComputedStyle(el).visibility) };
  // Its number and state are under its words' button there: forced, as Playwright would otherwise wait for a click to reach them.
  await item(1).locator(".spec-id").hover({ force: true });
  const overLine = await gray();
  await item(1).locator(".spec-id").click({ force: true });
  const opened = await expanded();
  await item(1).locator(".spec-state").click({ force: true });
  const closed = await expanded();
  check(
    overNote.gray === plain && overNote.buttons === "hidden" && overLine !== plain && opened === "true" && closed === "false",
    "its line turns gray only while the line itself is hovered, not what's under it; a click anywhere on it opens its words, and again closes them",
    { plain, overNote, overLine, opened, closed },
  );

  // ---- what it told the user: dimmed, after an ⓘ, with a line to reply on, and Mark as Done beside it
  const note = await told.evaluate((el) => ({
    icon: !!el.querySelector(":scope > svg.spec-told-icon"),
    color: getComputedStyle(el).color,
    words: getComputedStyle(el.closest(".spec-item").querySelector(".spec-text")).color,
    background: getComputedStyle(el).backgroundColor,
  }));
  const done = item(1).locator(".spec-reply button", { hasText: "Mark as Done" });
  check(
    note.icon && note.color !== note.words && note.background === "rgba(0, 0, 0, 0)" && same(await under(1), ["spec-told", "spec-reply"]) && (await done.count()) === 1,
    "what the agent told the user shows dimmed, after an ⓘ, with a line to reply on and Mark as Done under it",
    { note, under: await under(1), done: await done.count() },
  );

  // ---- a reply about it, typed on its line, goes as "[response 1] …": what the agent told the user leaves the item
  await item(1).locator(".spec-reply-input").fill("Use SQLite");
  await item(1).locator(".spec-reply-input").press("Enter");
  await until(() => userTexts().includes("[response 1] Use SQLite"), 5000);
  // Its reply started, then ended: sent, it's only asked for, which a moment can come before.
  await until(replying, 3000);
  await until(async () => !(await replying()), 15000);
  const afterReply = await under(1);
  check(
    userTexts().includes("[response 1] Use SQLite") && same(afterReply, []),
    "a reply about it goes as [response 1] …, and what the agent told the user leaves the item",
    { sent: userTexts().slice(-2), under: afterReply },
  );

  // ---- replied about, a done item's open again, until the agent says it's done again
  // As the page has it once its reply's closed there too.
  await until(async () => (await shownState(1)).label === null, 3000);
  const reopened = { state: await stateOf(1), shows: await shownState(1) };
  await add(`[response 1] ${tools(status(1, "done"))}`);
  await until(async () => (await stateOf(1)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  check(
    reopened.state === "queued" && reopened.shows.label === null && (await stateOf(1)) === "done" && userTexts().at(-1).startsWith("[response 1] /tool item_status"),
    "replied about, a done item's back in line, its line showing no state with no reply going; done again once the agent says so",
    { reopened, now: await stateOf(1), sent: userTexts().at(-1) },
  );

  // ---- a message added while a reply runs reaches it between its steps, and the chat keeps the order it went in
  await add(tools(status(2, "working"), ["bash", { command: "sleep 3" }], status(2, "done")));
  await until(async () => (await stateOf(2)) === "working", 10000);
  const spinning = await item(2).locator(".spec-state").evaluate((el) => ({ spin: el.classList.contains("spin"), label: el.getAttribute("aria-label") }));
  check(spinning.spin && spinning.label === "Working on it", "the item it's working on spins", spinning);
  await add(tools(status(3, "working"), ["tell_user", { id: 3, text: "Seen between steps" }], status(3, "done")));
  await until(async () => (await stateOf(3)) === "queued", 3000);
  const three = await shownState(3);
  check((await stateOf(3)) === "queued" && three.spin && three.label === "Working on it", "added while it works, an item's sent at once: in the works, like the rest, while the reply's going", { items: await items(), three });
  await shot("running");
  await until(async () => (await stateOf(3)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const order = saved().messages.slice(-4).map((m) => `${m.role}:${m.role === "user" ? m.text.slice(0, 3) : (m.parts ?? []).filter((p) => p.type?.startsWith("tool-")).map((p) => p.type.slice(5)).join(",")}`);
  check(
    (await item(3).locator(".spec-told").innerText()).includes("Seen between steps") && same(order, ["user:[2]", "assistant:item_status,bash", "user:[3]", "assistant:item_status,tell_user,item_status"]),
    "it reached the reply going as soon as its step ended, and the chat has it there, between the reply's steps",
    order,
  );

  // ---- Mark as Done, under what the agent told the user: it's gone, saved with the chat; nothing's sent, and the item's as it was
  {
    const sent = userTexts().length;
    const note = saved().messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-tell_user").at(-1)?.toolCallId;
    await item(3).getByRole("button", { name: "Mark as Done" }).click();
    await until(async () => same(await under(3), []) && saved().notesDone?.includes(note), 3000);
    await sleep(300);
    check(
      same(await under(3), []) && (await stateOf(3)) === "done" && userTexts().length === sent && !(await replying()) && !!note && saved().notesDone?.includes(note),
      "Mark as Done takes what the agent told the user away, saved with the chat: nothing's sent, and the item's as it was",
      { under: await under(3), state: await stateOf(3), sent: userTexts().slice(sent), notesDone: saved().notesDone, note },
    );
  }

  // ---- the agent can mark an item irrelevant (it no longer needs doing): a minus where done's ✓ goes; added to, it's open again
  {
    await add(`[response 2] ${tools(status(2, "irrelevant"))}`);
    await until(async () => (await stateOf(2)) === "irrelevant", 15000);
    await until(async () => !(await replying()), 15000);
    const dropped = { state: await stateOf(2), shows: await shownState(2), minus: await item(2).locator("svg.spec-state").evaluate((el) => el.classList.contains("lucide-minus")).catch(() => false) };
    await add(`[add to 2] ${tools(status(2, "done"))}`);
    await until(async () => (await stateOf(2)) === "done", 15000);
    await until(async () => !(await replying()), 15000);
    check(
      dropped.state === "irrelevant" && dropped.shows.label === "Irrelevant" && dropped.minus && (await stateOf(2)) === "done",
      "the agent's item_status marks an item irrelevant: a minus where done's ✓ goes; added to, it's open again, and done once the agent says so",
      { dropped, now: await stateOf(2) },
    );
  }

  // ---- the spec is its items: nothing else of the agent's replies, their text or other tool calls
  const specText = await page.locator(".spec-view").innerText();
  check(
    (await page.locator(".spec-full, .spec-work").count()) === 0 && !specText.includes("(mock) got:") && !specText.includes("Tool result"),
    "the spec shows its items and what the agent put to the user under them, and nothing else of its replies",
    specText.slice(0, 400),
  );
  const idle = await shownState(1).catch(() => null);
  check(idle?.label === "Done", "done, an item says so with no reply going", idle);

  // ---- an item's words can be selected: a drag across them selects some, and doesn't open or close it; a click still does.
  // The items have room between them.
  {
    const words = item(1).locator(".spec-text");
    const box = await words.boundingBox();
    const was = await words.getAttribute("aria-expanded");
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + Math.min(160, box.width - 4), box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    const selected = await page.evaluate(() => window.getSelection().toString());
    const afterDrag = await words.getAttribute("aria-expanded");
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await words.click();
    const afterClick = await words.getAttribute("aria-expanded");
    await words.click();
    const room = await page.evaluate(() => {
      const [a, b] = [...document.querySelectorAll(".messages:not([hidden]) .spec > .spec-item")].map((el) => el.getBoundingClientRect());
      return Math.round(b.top - a.bottom);
    });
    check(
      selected.length > 3 && afterDrag === was && afterClick !== was && room >= 8,
      "an item's words can be selected, and selecting them doesn't open or close it; a click does; 8px between items",
      { selected, was, afterDrag, afterClick, room },
    );
  }

  // ---- ⋯ Add more: a box under the item; what's typed there goes as [add to 1] …, part of the item after a blank line
  await item(1).locator(".spec-line").hover();
  await item(1).getByRole("button", { name: "More" }).click();
  const entries = await page.locator(".menu .menu-item").allInnerTexts();
  await page.getByRole("menuitem", { name: "Add more" }).click();
  const addBox = item(1).locator(".spec-add-input");
  await addBox.waitFor({ timeout: 3000 });
  const focused = await until(() => addBox.evaluate((el) => document.activeElement === el), 2000);
  const placeholder = await addBox.getAttribute("placeholder");
  // One line at first, as tall as the line to reply on; taller with each line typed.
  const tall = () => addBox.evaluate((el) => Math.round(el.getBoundingClientRect().height));
  const heights = [await tall()];
  await addBox.pressSequentially("With a dark mode");
  await addBox.press("Shift+Enter");
  await addBox.pressSequentially("and a light one");
  heights.push(await tall());
  await shot("add-more");
  await addBox.press("Enter");
  const added = "[add to 1] With a dark mode\nand a light one";
  await until(() => userTexts().includes(added), 5000);
  const words = item(1).locator(".spec-text");
  await until(async () => (await words.textContent()).endsWith("\n\nWith a dark mode\nand a light one"), 5000);
  const afterAdd = { state: await stateOf(1), closed: (await addBox.count()) === 0 };
  // All of its words, as they show opened.
  const wasOpen = (await words.getAttribute("aria-expanded")) === "true";
  if (!wasOpen) await words.click();
  const shownWords = await words.innerText();
  if (!wasOpen) await words.click();
  check(
    same(entries, ["Add more"]) && focused && placeholder === "Add more" && userTexts().at(-1) === added && afterAdd.closed && shownWords.endsWith("\n\nWith a dark mode\nand a light one"),
    "⋯ on a done item has Add more: a box under it, focused, saying so; Enter sends [add to 1] …, the box closes, and the item's words have it after a blank line",
    { entries, focused, placeholder, sent: userTexts().at(-1), afterAdd, shownWords: shownWords.slice(-60) },
  );
  check(afterAdd.state === "queued", "added to, a done item's back in line", afterAdd.state);
  check(heights[0] === 28 && heights[1] === 46, "the box is one line at first, as tall as the line to reply on, and a line taller for each line typed", heights);
  await until(async () => !(await replying()), 15000);
  await item(1).locator(".spec-line").hover();
  await item(1).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Add more" }).click();
  await addBox.waitFor({ timeout: 3000 });
  await addBox.press("Escape");
  const escaped = await until(async () => (await addBox.count()) === 0, 2000);
  await add(`[response 1] ${tools(status(1, "done"))}`);
  await until(async () => (await stateOf(1)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  check(escaped && (await stateOf(1)) === "done", "Escape closes the box; and the item's done again once the agent says so", { escaped, state: await stateOf(1) });

  // ---- pausing the item it's working on stops the reply now; resuming puts it back; revoking drops it
  await add(tools(status(4, "working"), ["bash", { command: "sleep 8" }], status(4, "done")));
  await until(async () => (await stateOf(4)) === "working", 10000);
  await item(4).locator(".spec-line").hover();
  const pausedAt = Date.now();
  await item(4).getByRole("button", { name: "Pause" }).click();
  await until(async () => (await stateOf(4)) === "paused", 5000);
  await until(async () => !(await replying()), 8000);
  const four = saved().messages.findIndex((m) => m.text.startsWith("[4] "));
  const slept = saved().messages.slice(four).some((m) => (m.parts ?? []).some((p) => p.type === "tool-bash" && p.state === "output-available"));
  check(
    (await stateOf(4)) === "paused" && userTexts().includes("[pause 4]") && !slept && Date.now() - pausedAt < 8000,
    "Pause sends [pause 4]: it's paused, and its reply stopped then, not when its command would have ended",
    { state: await stateOf(4), took: Date.now() - pausedAt, slept, sent: userTexts().slice(-2) },
  );
  await shot("paused");
  await item(4).locator(".spec-line").hover();
  await item(4).getByRole("button", { name: "Resume" }).click();
  await until(async () => userTexts().includes("[resume 4]"), 5000);
  await until(async () => (await stateOf(4)) === "queued", 5000);
  check((await stateOf(4)) === "queued", "Resume sends [resume 4]: it's back in line", await stateOf(4));
  // Its reply sleeps 8s again: room for a busy machine.
  await until(async () => !(await replying()), 30000);
  check((await item(4).locator("svg.spec-state").count()) === 0 && (await item(4).locator(".spec-state").count()) === 1, "not done, with no reply going, its line shows no state (its room kept)");
  await item(4).locator(".spec-line").hover();
  await item(4).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Revoke" }).click();
  await until(async () => (await stateOf(4)) === "revoked", 5000);
  const struck = await item(4).locator(".spec-text").evaluate((el) => getComputedStyle(el).textDecorationLine);
  check((await stateOf(4)) === "revoked" && userTexts().includes("[revoke 4]") && struck === "line-through", "⋯ Revoke sends [revoke 4]: it's struck through", { state: await stateOf(4), struck });
  await until(async () => !(await replying()), 15000);

  // ---- questions under an item, answered there as [response n] …; the agent goes on meanwhile
  const question = { id: 5, questions: [{ question: "Which database?", header: "Database", options: [{ label: "SQLite" }, { label: "Postgres" }] }] };
  await add(tools(status(5, "working"), ["ask_user", question]));
  const ask = item(5).locator(".spec-ask .questions");
  await ask.waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  check((await stateOf(5)) === "waiting" && (await item(5).locator("svg.spec-state").count()) === 0, "its questions show under it, which waits on the user", await stateOf(5));
  check(
    same(await under(5), ["spec-followup", "spec-ask", "spec-reply"]) && (await item(5).locator(".spec-followup").innerText()) === "Followup:",
    "over its questions, Followup:; the line to reply on right under them",
    await under(5),
  );
  await shot("asked");
  await ask.locator(".question-option", { hasText: "SQLite" }).click();
  await ask.locator('button:has-text("Submit")').click();
  await until(() => userTexts().includes("[response 5] Which database? SQLite"), 5000);
  await item(5).locator(".spec-ask").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await until(async () => !(await replying()), 15000);
  check(
    (await item(5).locator(".spec-ask").count()) === 0 && (await item(5).locator(".spec-followup").count()) === 0,
    "answered, the answers go as [response 5] …, and the questions leave the item, Followup: with them",
    { sent: userTexts().slice(-2), under: await under(5) },
  );

  // ---- what the agent waits on the user for, under its item; their reply ends that
  await add(tools(status(6, "working"), ["tell_user", { id: 6, text: "Here's the plan" }], ["wait_for_user", { id: 6, awaiting: "Review the plan", message: "The plan's in **PLAN.md**: does its order look right?" }]));
  await item(6).locator(".spec-waiting", { hasText: "Review the plan" }).waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  check(
    (await stateOf(6)) === "waiting" && same(await under(6), ["spec-followup", "spec-waiting", "spec-reply"]),
    "wait_for_user shows what it waits for under the item, after Followup:, and the item waits on the user: only that, the latest it put to them, not what it told them first",
    { state: await stateOf(6), under: await under(6), saved: saved().messages.slice(-5).map((m) => `${m.role}:${m.role === "user" ? m.text.slice(0, 14) : (m.parts ?? []).map((p) => p.type.replace("tool-", "")).join(",")}`) },
  );
  const waited = await item(6).locator(".spec-waiting").evaluate((el) => ({ what: el.querySelector(".spec-waiting-what")?.textContent, message: el.querySelector(".markdown")?.textContent, bold: el.querySelector(".markdown strong")?.textContent }));
  check(
    same(waited, { what: "Review the plan", message: "The plan's in PLAN.md: does its order look right?", bold: "PLAN.md" }),
    "under Followup:, what it waits for in a few words, then in full what to answer, as Markdown",
    waited,
  );
  await item(6).locator(".spec-reply-input").fill("Looks good");
  await item(6).locator(".spec-reply-input").press("Enter");
  await until(async () => (await stateOf(6)) === "queued", 5000);
  check((await item(6).locator(".spec-waiting").count()) === 0 && (await stateOf(6)) === "queued", "replied to, it no longer waits on them", await stateOf(6));
  await until(async () => !(await replying()), 15000);

  // ---- an action typed into the bar goes as typed; one on an item there isn't, doesn't
  await add("[pause 6]");
  await until(async () => (await stateOf(6)) === "paused", 5000);
  check(userTexts().at(-1) === "[pause 6]" && (await stateOf(6)) === "paused", "[pause 6] typed goes as typed, not as a new item", userTexts().at(-1));
  await until(async () => !(await replying()), 15000);
  const before = saved().messages.length;
  await add("[pause 99]");
  await page.locator(".thread-composer .error, .error", { hasText: "There's no item 99." }).first().waitFor({ timeout: 5000 }).catch(() => {});
  check(saved().messages.length === before && (await page.locator(".error", { hasText: "There's no item 99." }).count()) > 0, "an action on an item there isn't is refused, and says so");
  // Said in the input box, over what's typed, until something's typed.
  const inBox = await page.locator(".thread-composer .composer-box > .error-note", { hasText: "There's no item 99." }).count();
  await page.locator(".thread-composer textarea").press("End");
  await page.locator(".thread-composer textarea").type(" ");
  check(inBox === 1 && (await page.locator(".thread-composer .error-note").count()) === 0, "it's said in the input box, and goes once something's typed", inBox);
  await page.fill(".thread-composer textarea", "");

  // ---- what waits on the user that's about no item by its number shows under the items
  await page.evaluate(() => window.api.setAutoApprove(false));
  await add(tools(status(7, "working"), ["bash", { command: "echo approved > spec.txt" }], status(7, "done")));
  const approval = page.locator(".spec-view > .tool-call .approval");
  await approval.waitFor({ timeout: 15000 });
  const placedAt = await page.evaluate(() => [...document.querySelector(".spec-view").children].map((el) => el.classList[0]));
  check(
    (await approval.isVisible()) && (await page.locator(".spec-item .approval").count()) === 0 && same(placedAt, ["spec", "tool-call"]),
    "a command waiting for approval shows under the items, not under an item",
    placedAt,
  );
  await shot("approval");
  await approval.getByRole("button", { name: "Allow" }).click();
  await until(async () => (await stateOf(7)) === "done", 15000);
  check(fs.existsSync(path.join(REPO, "spec.txt")) && (await stateOf(7)) === "done", "allowed, it runs, and the item's done");
  await page.evaluate(() => window.api.setAutoApprove(true));
  await until(async () => !(await replying()), 15000);

  // ---- an item the agent finds is a question: answered under it, it's [question] from then on, its number gone
  await add(tools(["answer_question", { item: 8, answer: "With a **magic link**." }]));
  // The questions made here (the chat's first message, from before messages had a header, is one too).
  const questions = page.locator(".spec .spec-item", { has: page.locator(".spec-q") }).filter({ hasText: "/tool answer_question" });
  await questions.first().locator(".spec-answer").waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  await until(() => saved().messages.some((m) => m.role === "user" && m.text.startsWith("[question] /tool answer_question")), 5000);
  const asked = await questions.first().evaluate((el) => ({
    header: el.querySelector(".spec-id")?.textContent,
    // Its words where an item's are.
    lined: Math.abs(el.querySelector(".spec-text").getBoundingClientRect().left - document.querySelector(".spec .spec-item .spec-text").getBoundingClientRect().left) < 1,
    icon: !!el.querySelector(".spec-state svg"),
    under: [...el.children].slice(1).map((c) => c.classList[0]),
    answer: el.querySelector(".spec-answer .markdown")?.textContent,
    bold: el.querySelector(".spec-answer strong")?.textContent,
    // Its answer under its words, as what's under an item is under its words.
    aligned: Math.abs(el.querySelector(".spec-answer").getBoundingClientRect().left - el.querySelector(".spec-text").getBoundingClientRect().left) < 1,
  }));
  check(
    same(asked, { header: "-", lined: true, icon: false, under: ["spec-answer"], answer: "With a magic link.", bold: "magic link", aligned: true }),
    "an item that's a question: - in its number's place, its words where an item's are, and the answer under it, as Markdown, with nothing to reply on",
    asked,
  );
  await questions.first().locator(".spec-id").hover();
  const questionTip = await page.locator(".tooltip").innerText({ timeout: 3000 }).catch(() => null);
  await page.mouse.move(0, 0);
  check(questionTip === "Question", "its mark's tooltip says Question", questionTip);
  check(
    userTexts().some((t) => t.startsWith("[question] /tool answer_question")) && !userTexts().some((t) => t.startsWith("[8]")) && (await item(8).count()) === 0,
    "its message is [question] … from then on, not [8] …: it's out of the spec's numbers",
    userTexts().slice(-2).map((t) => t.slice(0, 30)),
  );
  // One sent as [question] …: a question from the start, which the agent answers with no number.
  const rows = await page.locator(".spec .spec-item").count();
  await add(`[question] ${tools(["answer_question", { answer: "Two of them." }])}`);
  await until(async () => (await questions.count()) === 2 && (await questions.nth(1).locator(".spec-answer").count()) === 1, 15000);
  await until(async () => !(await replying()), 15000);
  check(
    (await questions.nth(1).locator(".spec-answer").textContent()) === "Two of them." && userTexts().at(-1).startsWith("[question] /tool") && (await page.locator(".spec .spec-item").count()) === rows + 1,
    "one sent as [question] … goes as typed, and its answer shows under it",
    { answer: await questions.nth(1).locator(".spec-answer").textContent().catch(() => null), last: userTexts().at(-1).slice(0, 20) },
  );
  await shot("questions");

  // ---- with the browser beside the chat (a view of its own, over the page): an item's ⋯ menu opens inside the chat's
  // pane, as far as it would have gone past its edge, under the page
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.click('.side-new-option:has-text("Browser")');
  await page.locator(".browser-address").waitFor({ timeout: 5000 });
  await item(1).locator(".spec-line").hover();
  await item(1).getByRole("button", { name: "More" }).click();
  await page.locator(".menu").waitFor();
  await sleep(200);
  const placedMenu = await page.evaluate(() => {
    const pane = document.querySelector(".main-pane").getBoundingClientRect();
    const menu = document.querySelector(".menu").getBoundingClientRect();
    const more = document.querySelector('.spec-item [aria-label="More"][data-state="open"]').getBoundingClientRect();
    return { pane: [pane.left, pane.right], menu: [menu.left, menu.right], wouldPass: more.left + menu.width > pane.right };
  });
  await page.keyboard.press("Escape");
  check(
    placedMenu.wouldPass && placedMenu.menu[0] >= placedMenu.pane[0] && placedMenu.menu[1] <= placedMenu.pane[1],
    "with the browser beside the chat, an item's ⋯ menu opens inside the chat's pane, not past its edge, under the page",
    placedMenu,
  );
  const browserTab = page.locator(".side-tabs .side-tab", { hasText: "Browser" });
  await browserTab.hover();
  await browserTab.locator(".side-tab-close").click();

  // ---- Stop, in spec mode too: the input's button while a reply's going (Send again once something's typed). Stopped, the reply
  // ends then, and none starts for what it hadn't taken in yet: the agent's stopped until the user says more
  await add(tools(status(8, "working"), ["bash", { command: "sleep 8" }], status(8, "done")));
  await until(async () => (await stateOf(8)) === "working", 10000);
  const sendButton = () => page.locator(".thread-composer .send").getAttribute("aria-label");
  const stopShown = await sendButton();
  await add("Another one");
  await until(() => userTexts().at(-1) === "[9] Another one", 5000);
  await page.fill(".thread-composer textarea", "More");
  const sendShown = await sendButton();
  await page.fill(".thread-composer textarea", "");
  const stoppedAt = Date.now();
  await page.locator('.thread-composer button[aria-label="Stop"]').click();
  await until(async () => !(await replying()), 8000);
  const stopTook = Date.now() - stoppedAt;
  await sleep(1500);
  check(
    stopShown === "Stop" && sendShown === "Send" && stopTook < 6000 && !(await replying()) && (await stateOf(8)) === "stopped" && (await stateOf(9)) === "queued",
    "in spec mode, Stop shows while a reply's going, Send once something's typed: Stop ends the reply then, and none starts for the item left",
    { stopShown, sendShown, stopTook, replying: await replying(), eight: await stateOf(8), nine: await stateOf(9) },
  );

  // ---- the agent's told how a spec works
  await add("/system");
  await until(() => saved().messages.at(-1)?.role === "assistant" && saved().messages.at(-1).text.includes("spec"), 15000);
  const system = saved().messages.at(-1).text;
  check(
    ["- [3] Add a settings page: item 3", "- [pause 3]: stop working on item 3 until [resume 3]", "- [resume 3]: go on with item 3", "- [revoke 3]: drop item 3", "- [response 3] Use SQLite", "item_status(3, working | done | irrelevant)", "A [response 3] or [add to 3] opens it again", "- [add to 3] With a dark mode", "tell_user(3, text)", "ask_user(3, questions)", "wait_for_user(3, what, message)", "- [question] How does sign-in work?: a question, not an item", "answer_question(3, answer)"].every((line) => system.includes(line)),
    "the system prompt lists the messages and what shows under each item",
    system.slice(-900),
  );
  await until(async () => !(await replying()), 15000);

  // ---- Legacy again: the same chat, as the conversation it is
  await toggle.getByText("Chat", { exact: true }).click();
  await page.locator(".messages:not([hidden]) .message").first().waitFor();
  const conversation = await page.locator(".messages:not([hidden])").innerText();
  check(
    (await page.locator(".messages:not([hidden]) .spec").count()) === 0 && conversation.includes("[pause 4]") && conversation.includes("[response 1] Use SQLite") && conversation.includes("Should the app use SQLite or Postgres?"),
    "Legacy shows the same chat as a conversation: the numbered messages, the actions, and what the agent told the user",
    conversation.slice(0, 600),
  );

  // ---- questions a reply in Legacy waits on: in Spec, a card of their own under the items that answers the call itself,
  // so back in Legacy they're answered too, rather than waiting still
  await add(tool("ask_user", { questions: [{ question: "Which theme?", header: "Theme", options: [{ label: "Dark" }, { label: "Light" }] }] }));
  await page.locator(".messages:not([hidden]) .questions").waitFor({ timeout: 15000 });
  await toggle.getByText("Spec", { exact: true }).click();
  const card = page.locator(".spec-view > .tool-call .questions");
  await card.waitFor({ timeout: 5000 });
  check((await page.locator(".spec-view .questions").count()) === 1 && (await page.locator(".spec-item .questions").count()) === 0, "in Spec, they show once, as their own card under the items, not under an item");
  await card.locator(".question-option", { hasText: "Dark" }).click();
  await card.locator('button:has-text("Submit")').click();
  await until(async () => !(await replying()), 15000);
  await toggle.getByText("Chat", { exact: true }).click();
  await page.locator(".messages:not([hidden]) .message").first().waitFor();
  await sleep(300);
  const theme = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user" && p.input?.questions?.[0]?.question === "Which theme?");
  const legacyAsk = { waiting: await page.locator(".messages:not([hidden]) .questions").count(), answers: theme?.output?.answers, asMessage: userTexts().some((t) => t.includes("Which theme? Dark")) };
  check(
    legacyAsk.waiting === 0 && same(legacyAsk.answers, { "Which theme?": "Dark" }) && !legacyAsk.asMessage,
    "answered there, the call has the answers: back in Legacy nothing waits, and no answer went as a message",
    legacyAsk,
  );

  // ---- a new chat in spec mode starts as a spec, numbered from 1
  await toggle.getByText("Spec", { exact: true }).click();
  await page.locator(".sidebar-top .row-main", { hasText: "New chat" }).click();
  await page.waitForSelector(".new-chat");
  await page.fill(".new-chat textarea", tools(status(1, "working"), status(1, "done")));
  await page.press(".new-chat textarea", "Enter");
  const threads = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
  const created = await until(() => threads().find((t) => t.messages[0]?.text?.startsWith("[1] /tool item_status")) ?? null, 10000);
  await until(async () => (await stateOf(1)) === "done", 15000);
  check(!!created && (await stateOf(1)) === "done" && created.spec === undefined, "a new chat started in spec mode: its first message is [1] …, worked on", created?.messages?.[0]?.text);

  // ---- an earlier version's spec: what had started is in the chat; what hadn't joins it, numbered
  await chatRow("Paused before").locator(".row-main").click();
  await item("Never started").waitFor({ timeout: 5000 });
  check(same(await items(), ["- Paused before [waiting]", "1 Never started [queued]"]), "an earlier version's spec: its started item as written, the one that hadn't as [1] …", await items());
  // An item with no number that waits on the user has a line to reply on too: "[response] …".
  const earlier = item("Paused before");
  check((await earlier.locator(".spec-waiting").innerText()) === "Pick a name" && (await earlier.locator(".spec-reply-input").count()) === 1, "one of them with no number, waiting on the user, has a line to reply on");
  await earlier.locator(".spec-reply-input").fill("Call it Foo");
  await earlier.locator(".spec-reply-input").press("Enter");
  const earlierSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${EARLIER}.json`), "utf8"));
  await until(() => earlierSaved().messages.some((m) => m.role === "user" && m.text === "[response] Call it Foo"), 5000);
  await until(async () => (await earlier.getAttribute("data-state")) !== "waiting", 5000);
  check(
    earlierSaved().messages.some((m) => m.role === "user" && m.text === "[response] Call it Foo") && (await earlier.getAttribute("data-state")) !== "waiting" && (await earlier.locator(".spec-waiting").count()) === 0,
    "which goes as [response] …, and it no longer waits",
    { sent: earlierSaved().messages.map((m) => m.text) },
  );
  await until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), EARLIER)), 15000);

  // ---- an earlier version going on with an item ("Go on with this, from where you stopped: …") is part of that item
  await chatRow("Gone on with").locator(".row-main").click();
  await item("Gone on with").locator(".spec-ask").waitFor({ timeout: 5000 });
  check(
    same(await items(), ["- Gone on with [waiting]"]) && same(await under("Gone on with"), ["spec-followup", "spec-ask", "spec-reply"]),
    "it's one item, waiting on what it asked, with the line to reply on right under that",
    { items: await items(), under: await under("Gone on with") },
  );
  const resumedAsk = item("Gone on with").locator(".spec-ask .questions");
  await resumedAsk.locator(".question-option", { hasText: "Leave it" }).click();
  await resumedAsk.locator('button:has-text("Submit")').click();
  const resumedSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${RESUMED}.json`), "utf8"));
  await until(() => resumedSaved().messages.some((m) => m.text === "[response] Remove it? Leave it"), 5000);
  const resumedReplying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), RESUMED);
  await until(resumedReplying, 3000);
  await until(async () => !(await resumedReplying()), 15000);
  await until(async () => (await item("Gone on with").locator(".spec-ask").count()) === 0, 3000);
  check(
    (await item("Gone on with").locator(".spec-ask").count()) === 0 && resumedSaved().messages.some((m) => m.text === "[response] Remove it? Leave it"),
    "answered, it goes as [response] …, and its question leaves the item",
    { sent: resumedSaved().messages.map((m) => m.text) },
  );

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
