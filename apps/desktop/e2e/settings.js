// Settings as one page, in the built app, hidden, with a mock model (--mock-ai): every section one under the other, 24
// apart, each its name in a divider over its rows; the one at the page's top chosen in its sidebar as it
// scrolls (and at its end, the last), and one chosen there (or shown, for a project's View in Settings) scrolled to and kept
// chosen, then shown again as Settings opens again. Configurations' last row, the app's Version, with Check for updates
// (Update once one's known). Skills'
// read-only System prompt, the app's own part of each agent's. The lists of closed chats and archived worktrees naming
// their projects only when there's more than one. And atop a spec (and its tests), its System prompt: only the
// worktree's AGENTS.md and CLAUDE.md, as a chat still has the whole of it.
// Usage: node e2e/settings.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "settings");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");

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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "spec", autoApprove: true }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const repo = (name, files) => {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: dir, env });
  return dir;
};
const worktree = (dir, name) => {
  const at = path.join(WORK, "worktrees", name);
  execFileSync("git", ["worktree", "add", "-qb", name, at], { cwd: dir, env });
  return at;
};
const SHOP = repo("shop", { "README.md": "# Shop\n", "AGENTS.md": "# Rules\n\n- Keep the cart fast.\n", "CLAUDE.md": "Prefer small commits.\n" });
const BLOG = repo("blog", { "README.md": "# Blog\n" });
const SHOP_WT = ["storefront", "checkout", "search"].map((name) => worktree(SHOP, name));
const DRAFTS = worktree(BLOG, "drafts");
fs.writeFileSync(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-shop", name: "shop", path: SHOP },
    { id: "p-blog", name: "blog", path: BLOG },
  ]),
);
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: SHOP_WT.slice(1), branches: {} }));
// Its worktrees are where Dispatch makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
const at = Date.now() - 3_600_000;
const thread = (id, title, projectId, worktreePath, worktreeLabel, mode, messages, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId, worktreePath, worktreeLabel, title, mode, createdAt: at, updatedAt: at, readAt: at, messages, ...extra }),
  );
const spec = (id) => [
  { id: `${id}-1`, role: "user", text: "[text 1] Plan the store", createdAt: at },
  { id: `${id}-2`, role: "assistant", text: "", parts: [{ type: "tool-item_status", toolCallId: `${id}-t`, state: "output-available", input: { id: 1, status: "done" }, output: "Shown to the user." }], createdAt: at + 1, finished: true },
];
thread("aaaaaaaa-0000-4000-8000-000000000001", "Plan", "p-shop", SHOP, "main", "spec", spec("s"));
// Plan's task's agent, after it: a tab over its chat, with no row of its own.
thread("aaaaaaaa-0000-4000-8000-000000000002", "Talk", "p-shop", SHOP, "main", "legacy", [
  { id: "c-1", role: "user", text: "Hi", createdAt: at },
  { id: "c-2", role: "assistant", text: "Hello.", parts: [{ type: "text", text: "Hello." }], createdAt: at + 1, finished: true },
], { createdAt: at + 1 });
thread("aaaaaaaa-0000-4000-8000-000000000003", "Posts", "p-blog", BLOG, "main", "spec", spec("b"));
thread("aaaaaaaa-0000-4000-8000-000000000004", "Old idea", "p-shop", SHOP_WT[0], "storefront", "spec", [], { archivedAt: at + 10 });
thread("aaaaaaaa-0000-4000-8000-000000000005", "Older idea", "p-shop", SHOP, "main", "spec", [], { archivedAt: at + 5 });
// The blog's drafts worktree's chat: a task on the blog's Kanban, whose menu archives the worktree.
thread("aaaaaaaa-0000-4000-8000-000000000006", "Draft posts", "p-blog", DRAFTS, "drafts", "spec", []);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  await page.waitForSelector(".sidebar");
  const modal = page.locator(".page.settings");
  /** A project's row in the sidebar, by its name. */
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  /** Opens a task from its project's Kanban: the project's row in the sidebar, then the task's, named for its first chat. */
  const openTask = async (project, title) => {
    await projectRow(project).locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  };
  // Where each section's top is in the page (0: at its top), how tall it is and how far down what's in it goes, the name in
  // the divider it starts with, the sidebar's names, and which one the sidebar has chosen.
  const layout = () =>
    page.evaluate(() => {
      const view = document.querySelector(".page.settings .settings-page");
      const top = view.getBoundingClientRect().top;
      return {
        view: view.clientHeight,
        scrolled: view.scrollTop,
        // How far down its top fade goes now (none at its top, 24 once scrolled 24), and where what's scrolled to stops.
        fade: parseFloat(getComputedStyle(view).getPropertyValue("--fade-start")) || 0,
        padding: parseFloat(getComputedStyle(view).scrollPaddingTop) || 0,
        end: view.scrollTop >= view.scrollHeight - view.clientHeight - 1,
        sections: [...view.querySelectorAll(".settings-section")].map((s) => ({
          id: s.dataset.section,
          top: Math.round(s.getBoundingClientRect().top - top),
          exact: s.getBoundingClientRect().top - top,
          height: Math.round(s.getBoundingClientRect().height),
          filled: Math.round(s.lastElementChild.getBoundingClientRect().bottom - s.getBoundingClientRect().top),
          name: s.firstElementChild.matches(".divider") ? s.firstElementChild.textContent : null,
          // Its divider: how far in from its left its name starts, and which sides of the name have a line.
          lead: (() => {
            const words = document.createRange();
            words.selectNodeContents(s.firstElementChild);
            return Math.round(words.getBoundingClientRect().left - s.firstElementChild.getBoundingClientRect().left);
          })(),
          lines: ["::before", "::after"].filter((side) => getComputedStyle(s.firstElementChild, side).content !== "none"),
        })),
        names: [...document.querySelectorAll(".page.settings .settings-nav-item")].map((n) => n.textContent),
        chosen: [...document.querySelectorAll('.page.settings .settings-nav-item[data-state="active"]')].map((n) => n.textContent),
      };
    });
  const sectionOf = (got, id) => got.sections.find((s) => s.id === id);
  // In view from its top: where one of the last few is, scrolled to (they can't reach the page's top).
  const inView = (got, id) => {
    const s = sectionOf(got, id);
    return !!s && s.top >= 0 && s.top < got.view;
  };
  // At the page's top, as far as it goes: just under its top fade (the page's scroll padding, 24 down), none of it faded; the
  // first at the very top, with nothing over it, so no fade.
  const atTop = async (id, label) => until(async () => {
    const got = await layout();
    const s = sectionOf(got, id);
    return !!s && s.top === (got.scrolled === 0 ? 0 : got.padding) && s.top >= got.fade && same(got.chosen, [label]) && got;
  }, 4000);

  // ---- a project's View in Settings (its menu's S) as Settings first opens: its section, scrolled to at once (the others
  // above still loading), and chosen, though at the page's end, where the last is the one in view; the last, as far down as
  // it goes
  const projectSettings = async (name) => {
    await projectRow(name).click({ button: "right" });
    await page.locator('[role="menu"]').waitFor();
    await page.keyboard.press("s");
    await modal.waitFor();
    await sleep(1200);
    const got = await layout();
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    return got;
  };
  let got = await projectSettings("shop");
  check(got.end && inView(got, "project:p-shop") && same(got.chosen, ["shop"]), "a project's View in Settings opens at its section, the page as far down as it goes, chosen, as what's above it loads", got);
  got = await projectSettings("blog");
  const blog = sectionOf(got, "project:p-blog");
  check(got.end && blog?.top > 0 && blog.top + blog.height + 32 === got.view && same(got.chosen, ["blog"]), "the last project's: scrolled to the page's end, 32 under it, chosen", got);

  // ---- one page: every section, each its name in a divider over its rows, as tall as they are, the next 24 under it
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await modal.waitFor();
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Account$/ }).click();
  got = (await atTop("account", "Account")) || (await layout());
  check(
    same(got.sections.map((s) => s.id), ["account", "share", "providers", "configurations", "skills", "archived", "worktrees", "projects", "project:p-shop", "project:p-blog"]),
    "every section, in the sidebar's order, the projects' last",
    got.sections.map((s) => s.id),
  );
  check(
    same(got.sections.map((s) => s.name), got.names),
    "each its name in a divider over it, as the sidebar has it",
    { sections: got.sections.map((s) => s.name), sidebar: got.names },
  );
  check(
    got.sections.every((s) => s.lead === 0 && same(s.lines, ["::after"])),
    "each divider's name at its left, its line on to the right of it",
    got.sections.map(({ id, lead, lines }) => ({ id, lead, lines })),
  );
  check(
    got.sections.every((s, i) => s.height === s.filled && (i === 0 || s.top === got.sections[i - 1].top + got.sections[i - 1].height + 24)),
    "each as tall as what's in it, the next 24 under it: no room under one with little in it, and the same between each",
    got.sections.map(({ id, top, height, filled }) => ({ id, top, height, filled })),
  );
  check(got.sections.every((s) => Math.abs(s.exact - Math.round(s.exact)) < 0.01), "each on a whole pixel", got.sections.map((s) => s.exact));
  check(got.scrolled === 0 && same(got.chosen, ["Account"]), "chosen there, Account, the first, is at the page's top", got);
  // Account's GitHub: the account linked to it, which PR reviewers go by; Connect links one (the checks' stand-in at once).
  const gitHubRow = page.locator('.page.settings [data-section="account"] .setting', { has: page.locator('.setting-label:text-is("GitHub")') });
  await gitHubRow.getByRole("button", { name: "Connect" }).waitFor({ timeout: 5000 });
  check((await gitHubRow.locator(".setting-value").innerText()) === "", "Account: GitHub, with Connect while none's linked", await gitHubRow.innerText());
  await gitHubRow.getByRole("button", { name: "Connect" }).click();
  await gitHubRow.locator(".setting-value", { hasText: "@dispatch-tester" }).waitFor({ timeout: 5000 });
  check((await gitHubRow.getByRole("button", { name: "Connect" }).count()) === 0, "Connect links it: its login, and no Connect", await gitHubRow.innerText());
  const reposRow = page.locator('.page.settings [data-section="account"] .setting', { has: page.locator('.setting-label:text-is("Repos")') });
  check(
    (await reposRow.locator(".setting-value").innerText()) === "void-dispatch’s access" && (await reposRow.getByRole("button", { name: "Configure" }).count()) === 1,
    "then Repos: void-dispatch’s access, with Configure (GitHub's page for it)",
    await reposRow.innerText(),
  );
  await shot("providers");

  // ---- chosen in the sidebar: scrolled to its top, and chosen
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Configurations$/ }).click();
  got = await atTop("configurations", "Configurations");
  check(!!got, "choosing a section in the sidebar scrolls it to the page's top, and chooses it", got || (await layout()));
  // The fade follows the scroll a frame later: once it has, all of it over the section's divider.
  const faded = await until(async () => {
    const now = await layout();
    return now.fade === 24 && now;
  }, 2000);
  check(
    !!faded && faded.padding === 24 && sectionOf(faded, "configurations").top === 24 && sectionOf(faded, "configurations").top >= faded.fade,
    "scrolled to just under the page's top fade, its divider clear of it: 24 down, where the fade (24) ends",
    faded && { padding: faded.padding, fade: faded.fade, top: sectionOf(faded, "configurations").top },
  );
  await shot("configurations");

  // ---- Configurations' last row, Version: the app's, and Check for updates (run from source, it finds none: Up to date); once
  // one's known, that it's ready, with Update (which puts it in: never clicked here) in Check for updates' place
  const VERSION = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")).version;
  const versionRow = page.locator('.page.settings [data-section="configurations"] .setting').last();
  const version = async () => ({
    label: await versionRow.locator(".setting-label").innerText(),
    value: await versionRow.locator(".setting-value").innerText(),
    buttons: await versionRow.getByRole("button").allInnerTexts(),
    last: await versionRow.evaluate((el) => el === el.parentElement.lastElementChild),
  });
  await versionRow.locator(".setting-value", { hasText: VERSION }).waitFor({ timeout: 5000 });
  let shownVersion = await version();
  check(
    shownVersion.label === "Version" && shownVersion.last && shownVersion.value === VERSION && same(shownVersion.buttons, ["Check for updates"]),
    "Configurations ends with Version: the app's, and Check for updates",
    { ...shownVersion, VERSION },
  );
  await versionRow.getByRole("button", { name: "Check for updates" }).click();
  await versionRow.locator(".setting-value", { hasText: "Up to date" }).waitFor({ timeout: 5000 }).catch(() => {});
  shownVersion = await version();
  check(shownVersion.value === `${VERSION} · Up to date` && same(shownVersion.buttons, ["Check for updates"]), "Check for updates: none newer (run from source, there's none to find), so Up to date", shownVersion);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: true }));
  await versionRow.getByRole("button", { name: "Update", exact: true }).waitFor({ timeout: 5000 }).catch(() => {});
  shownVersion = await version();
  check(shownVersion.value === `${VERSION} · 9.9.9 is ready` && same(shownVersion.buttons, ["Update"]), "a newer version known, downloaded: it's ready, Update in Check for updates' place", shownVersion);
  await shot("version");

  // ---- scrolled by hand: the one across the line a divider's height down the page (SettingsModal's LINE) is chosen
  const scrollTo = (id, offset) =>
    page.evaluate(
      ([id, offset]) => {
        const view = document.querySelector(".page.settings .settings-page");
        const section = view.querySelector(`[data-section="${id}"]`);
        const line = 36;
        view.scrollTop += section.getBoundingClientRect().top - view.getBoundingClientRect().top + offset * line;
      },
      [id, offset],
    );
  await scrollTo("configurations", -1.1);
  const chosen = async (label) => until(async () => same((await layout()).chosen, [label]), 3000);
  check(await chosen("Providers"), "scrolled to where a section's top is just below the line: the one above it's chosen", await layout());
  await scrollTo("configurations", -0.9);
  check(await chosen("Configurations"), "and where it's just above it: that one", await layout());
  await page.mouse.move(900, 500);
  await page.evaluate(() => (document.querySelector(".page.settings .settings-page").scrollTop = 0));
  check(await chosen("Account"), "scrolled back to the page's top: the first", await layout());
  await scrollTo("configurations", 0);
  check(await chosen("Configurations"), "scrolled onto the next: chosen", await layout());

  // ---- shown again as it opens again
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await modal.waitFor();
  check(!!(await atTop("configurations", "Configurations")), "opened again, it's at the section last in view", await layout());

  // ---- at the page's end: the last chosen, though it can't reach the page's top; one of the last few chosen there stays so
  await page.evaluate(() => {
    const view = document.querySelector(".page.settings .settings-page");
    view.scrollTop = view.scrollHeight;
  });
  check(await chosen("blog"), "scrolled by hand to the page's end: the last section's chosen", await layout());
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Configurations$/ }).click();
  check(!!(await atTop("configurations", "Configurations")), "chosen in the sidebar again, back up the page");
  await page.locator(".page.settings .settings-nav-item", { hasText: /^shop$/ }).click();
  await sleep(500);
  got = await layout();
  check(got.end && inView(got, "project:p-shop") && same(got.chosen, ["shop"]), "one of the last few chosen: scrolled to as far as the page goes, at its end, and it's chosen, not the last", got);
  // something done in the page then, a skill opened over it: nothing moves but the skill
  const prompted = page.locator('.page.settings .skill[data-skill="system-prompt"]');
  const was = (await prompted.locator(".skill-trigger").boundingBox()).y;
  await prompted.locator(".skill-trigger").click();
  await prompted.locator("textarea").waitFor({ timeout: 5000 });
  await sleep(400);
  const now = (await prompted.locator(".skill-trigger").boundingBox()).y;
  check(Math.abs(now - was) < 1 && same((await layout()).chosen, ["shop"]), "a skill opened over it there: it stays where it was, not scrolled away to the project, which stays chosen", { was, now, chosen: (await layout()).chosen });
  await prompted.locator(".skill-trigger").click();
  await until(async () => (await prompted.locator("textarea").count()) === 0, 3000);
  await scrollTo("configurations", -0.9);
  check(await chosen("Configurations"), "scrolled from there by hand: the one across the line chosen again", await layout());

  // ---- Skills' System prompt: the app's own part of each agent's, to read
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Skills$/ }).click();
  // Each skill's its name at first: opened, its box.
  await page.locator('.page.settings .skill[data-skill="system-prompt"] .skill-trigger').click();
  const field = page.locator('.page.settings .skill[data-skill="system-prompt"] textarea');
  await field.waitFor({ timeout: 5000 });
  const prompt = await field.inputValue();
  check(
    prompt.includes("You are a coding agent in Dispatch") && prompt.includes("You work in the git worktree at <worktree> (<branch>).") && prompt.includes("The user works from a spec.") && prompt.trimEnd().endsWith("Be concise."),
    "Skills has the System prompt: the app's own part, a spec's, its worktree as placeholders",
    prompt.slice(0, 300),
  );
  check(!prompt.includes("Keep the cart fast") && !prompt.includes("instructions for agents"), "without any worktree's instructions", prompt.slice(-300));
  check((await field.getAttribute("readonly")) !== null, "read-only");
  await field.click();
  await page.keyboard.type("xyz");
  check((await field.inputValue()) === prompt, "typing in it changes nothing");
  await field.evaluate((el) => el.closest(".skill").scrollIntoView());
  await shot("system-prompt");

  // ---- closed chats and archived worktrees: no project named while they're all one project's
  const where = (section) => page.locator(`.page.settings [data-section="${section}"] .archived li`).evaluateAll((lis) => lis.map((li) => [li.querySelector(".label").textContent, li.querySelector(".where")?.textContent ?? null]));
  check(same(await where("archived"), [["Old idea", "storefront"], ["Older idea", "main"]]), "closed chats, all one project's: each with its worktree only", await where("archived"));
  check(same(await where("worktrees"), [["checkout", null], ["search", null]]), "archived worktrees, all one project's: their names only", await where("worktrees"));
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  // Another project's worktree archived too: the blog's drafts, from its task's menu on the blog's Kanban.
  await projectRow("blog").locator(".row-main").click();
  const drafts = page.locator('.kanban .task-row[data-title="Draft posts"]');
  await drafts.click({ button: "right" });
  await page.locator('[role="menu"]').waitFor();
  await page.keyboard.press("a");
  await until(async () => (await drafts.count()) === 0, 5000);
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await modal.waitFor();
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Archived worktrees$/ }).click();
  await until(async () => (await where("worktrees")).length === 3, 5000);
  check(same(await where("worktrees"), [["checkout", "shop"], ["search", "shop"], ["drafts", "blog"]]), "one of another project's archived too: each with its project", await where("worktrees"));
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });

  // ---- atop a spec, its System prompt: only the worktree's AGENTS.md and CLAUDE.md
  await openTask("shop", "Plan");
  await page.locator(".spec .spec-item").first().waitFor({ timeout: 10000 });
  const card = page.locator(".messages:not([hidden]) .instructions");
  await card.waitFor({ timeout: 8000 });
  check(
    (await card.locator(".instructions-label").innerText()) === "System prompt" && same(await card.locator(".instructions-file").allInnerTexts(), ["AGENTS.md", "CLAUDE.md"]),
    "atop a spec: its System prompt, the worktree's AGENTS.md and CLAUDE.md",
    await card.innerText(),
  );
  check((await page.locator(".messages:not([hidden]) .system-prompt-card").count()) === 0, "and not the app's part");
  await card.locator(".instructions-head").click();
  await card.locator(".instructions-body").waitFor();
  const body = await card.locator(".instructions-body").innerText();
  check(body.includes("Keep the cart fast.") && body.includes("Prefer small commits.") && !body.includes("coding agent"), "opened: just what those files say", body);
  await shot("spec");
  await openTask("blog", "Posts");
  await page.locator(".spec .spec-item").first().waitFor({ timeout: 10000 });
  await sleep(500);
  check((await page.locator(".messages:not([hidden]) :is(.instructions, .system-prompt-card)").count()) === 0, "a worktree with neither: no System prompt atop its spec");

  // ---- a chat still has the whole of it, exactly as the model gets it, and the files apart: Talk, Plan's task's agent, on its tab
  await openTask("shop", "Plan");
  await page.locator(".main-header .main-tab", { hasText: "Agent 1" }).click();
  await page.locator(".messages:not([hidden]) .system-prompt-card").waitFor({ timeout: 8000 });
  check((await page.locator(".messages:not([hidden]) .instructions .instructions-label").innerText()) === "Instructions", "a chat: its whole system prompt, and the instruction files apart");
  const TALK = "aaaaaaaa-0000-4000-8000-000000000002";
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), TALK);
  const talk = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${TALK}.json`), "utf8"));
  await page.fill(".thread-composer textarea", "/system");
  await page.press(".thread-composer textarea", "Enter");
  await until(replying, 3000);
  await until(async () => !(await replying()) && talk().messages.at(-1).role === "assistant", 20000);
  const modelGot = talk().messages.at(-1).text;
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
  await page.locator(".messages:not([hidden]) .system-prompt-head").click();
  const shownPrompt = page.locator(".messages:not([hidden]) .system-prompt");
  await until(async () => (await shownPrompt.innerText().catch(() => "")).length > 0, 5000);
  check((await page.evaluate(() => (window.__stopSeeing(), window.__openedEmpty))) === false, "it opens with the prompt already in it, at its whole height, not empty and then full");
  const whole = await shownPrompt.innerText();
  check(whole === modelGot, "exactly as the model got it", { shown: whole.slice(-200), got: modelGot.slice(-200) });
  check(whole.includes("coding agent in Dispatch") && whole.includes("Keep the cart fast."), "the whole: the app's and the worktree's", whole.slice(-200));

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
