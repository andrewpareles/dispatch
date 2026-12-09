// No frame shows a passing state: around the interactions that once did, each frame and each change to
// the page is recorded, and anything between the state before and the state after fails. A row dropped
// in the sidebar goes straight to its place; a renamed row never shows its old name again; a new
// project's name stays until its row takes its place; a closed chat's row goes with its menu (a chat in no project's: a
// task's other chats are its agents, with no rows); a chat
// sent from the new chat page shows its page at once, then the chat, its reply started, nothing between; a
// reply streaming in keeps the chat at its bottom in every frame; an answered question goes straight to
// its line; the changes and a file open colored, the files' tree drawn, from their first frame, each tab
// straight from the one before; a file opened replaces the last one at once.
// Usage: node e2e/flicker-sweep.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "flicker-sweep");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- scratch repos: "demo" with four tasks, and two more projects
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
const repo = (dir) => {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), "# Demo\nhello\n");
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, "src", `file${i}.ts`), `export const x${i} = ${i};\n`.repeat(30));
  git(dir, "init", "-qb", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
};
repo(REPO);
const worktrees = {};
for (const name of ["feature", "other", "third", "fourth"]) {
  worktrees[name] = path.join(WORK, `demo-${name}`);
  git(REPO, "worktree", "add", "-qb", name, worktrees[name]);
}
// Changes to show: a file of code and a Markdown one.
fs.writeFileSync(path.join(worktrees.feature, "README.md"), "# Demo\nhello there\n");
fs.writeFileSync(path.join(worktrees.feature, "src", "file0.ts"), "export const x0 = 10;\n".repeat(3));
const projects = [{ id: "p-demo", name: "demo", path: REPO }];
for (const name of ["alpha", "beta"]) {
  repo(path.join(WORK, name));
  projects.push({ id: `p-${name}`, name, path: path.join(WORK, name) });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify(projects));
const chat = (title, worktree, minutesAgo, messages, projectId = "p-demo") => {
  const id = randomUUID();
  const at = Date.now() - minutesAgo * 60_000;
  const name = worktree ? path.basename(worktree).replace("demo-", "") : "";
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId, worktreePath: worktree, worktreeLabel: name, title, createdAt: at, updatedAt: at, readAt: Date.now(), messages }));
};
const said = (text, reply) => [
  { id: randomUUID(), role: "user", text, createdAt: 1 },
  { id: randomUUID(), role: "assistant", text: reply, createdAt: 2 },
];
chat("Plan the API", worktrees.feature, 30, said("Plan the API", "Here's the plan."));
chat("Fix the tests", worktrees.feature, 20, said("Fix the tests", "Done: the tests pass."));
chat("Other work", worktrees.other, 10, said("Other work", "Here it is."));
// A chat in no project: a row of its own, under No Project (Fix the tests, Plan the API's agent, has none).
chat("A loose idea", null, 5, said("A loose idea", "Noted."), null);

// In the page from its start: each frame (after the app's own rAF callbacks), and each change to the
// page, `digest`'s value, kept when it changes. window.__watch.start(digest), then .stop() for the values.
const RECORDER = `(() => {
  const raf = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  let digest = null, log = null, frame = 0, sampler = null;
  const sample = (kind) => {
    if (!log) return;
    let v;
    try { v = JSON.stringify(digest()); } catch (e) { v = "error: " + e.message; }
    if (log.at(-1)?.v !== v) log.push({ kind, frame, v });
  };
  const arm = () => {
    if (sampler !== null) cancel(sampler);
    sampler = raf(() => { sampler = null; if (!log) return; frame++; sample("frame"); arm(); });
  };
  window.requestAnimationFrame = (cb) => { const id = raf(cb); if (log) arm(); return id; };
  new MutationObserver(() => sample("dom")).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__watch = {
    start(fn) { digest = fn; log = []; frame = 0; sample("start"); arm(); },
    stop() { sample("end"); const out = log; log = null; return out.map((s) => ({ ...s, v: JSON.parse(s.v) })); },
  };
})();`;

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // The recorder goes in before the app's own scripts.
  await app.context().addInitScript(RECORDER);
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });
  await page.locator(".composer-footer .pill[aria-label=Model]").waitFor();

  /** Records `digest` (a function of the page's alone) while `act` runs and for `settle` ms after; the distinct values in order. */
  const watch = async (digest, act, settle = 900) => {
    await page.evaluate(`window.__watch.start(${digest})`);
    await sleep(120);
    await act();
    await sleep(settle);
    return page.evaluate(() => window.__watch.stop());
  };
  const values = (log) => log.map((s) => s.v);
  const row = (label) => page.locator(".sidebar .row", { has: page.locator(`.label:text-is("${label}")`) }).first();
  const chatRow = (title) => page.locator(`.tree .row[data-title="${title}"]`).first();
  const menuItem = (text) => page.locator(`[role=menu] [role=menuitem]:has-text("${text}")`).first();
  const more = async (label) => {
    await row(label).hover();
    await row(label).locator(".row-buttons button[aria-label=More]").click();
  };
  /** Once the reply going in the chat shown has ended, here and in the main process. */
  const replied = async () => {
    await page.locator('.thread-composer button[aria-label="Send"]').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => window.api.getState().then((s) => s.replying.length === 0), null, { timeout: 20000 });
    await sleep(300);
  };
  const center = async (locator) => {
    const b = await locator.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  // ---- dropping a row: it goes straight to its new place, nothing moving back toward where it was
  /** The sortable rows (projects and their tasks), as label@top, in the order shown. */
  const rows = () =>
    [...document.querySelectorAll(".tree .group")].flatMap((g) => {
      const r = g.querySelector(":scope > .row");
      const label = r?.querySelector(".label")?.textContent;
      return label ? [`${label}@${Math.round(r.getBoundingClientRect().top)}`] : [];
    });
  const drop = async (what, from, to) => {
    const labels = (list) => list.map((r) => r.split("@")[0]);
    const before = labels(await page.evaluate(`(${rows})()`));
    const moved = await from.locator(".label").first().textContent();
    const onto = await to.locator(".label").first().textContent();
    // Where it lands: in the target's place, as dnd-kit's sorting puts it.
    const expected = [...before];
    expected.splice(expected.indexOf(moved), 1);
    expected.splice(before.indexOf(onto), 0, moved);
    const a = await center(from);
    const b = await center(to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(a.x, a.y + ((b.y - a.y) * i) / 10 + (b.y > a.y ? 4 : -4));
      await sleep(20);
    }
    await sleep(400);
    const log = await watch(rows, () => page.mouse.up());
    const seen = values(log);
    // While dragged, then dropped: two states, the second in the new order.
    check(seen.length === 2 && JSON.stringify(labels(seen[1])) === JSON.stringify(expected), `${what}: dropped straight into its place`, { expected, seen });
  };
  // A task's row is named for its chat (feature's, other's); with none yet, for its branch.
  await drop("a task dropped down", row("Plan the API"), row("third"));
  await drop("a task dropped up", row("fourth"), row("Other work"));
  await drop("a project dropped down", row("alpha"), row("beta"));
  await drop("a project dropped up", row("beta"), row("demo"));

  // ---- renaming rows: once the name's typed, the row shows the new one, never the old one again
  /** Once a name's input has the focus (a frame after it shows), its text selected. */
  const typing = () => page.waitForFunction(() => document.activeElement?.matches(".row-input") && document.activeElement.selectionEnd === document.activeElement.value.length);
  const renamed = async (what, label, open, name, shown = name) => {
    await open();
    await typing();
    await page.keyboard.type(name);
    const log = await watch(
      () => ({ input: !!document.querySelector(".tree .row-input"), labels: [...document.querySelectorAll(".tree .row .label")].map((l) => l.textContent) }),
      async () => {
        await page.keyboard.press("Enter");
        await page.locator(".tree .row-input").waitFor({ state: "detached", timeout: 15000 });
      },
    );
    const after = values(log).filter((v) => !v.input);
    check(after.length > 0 && after.every((v) => v.labels.includes(shown) && !v.labels.includes(label)), `${what}: the row's old name doesn't show again`, values(log));
  };
  await renamed("a project renamed", "demo", async () => {
    await more("demo");
    await menuItem("Rename").click();
  }, "demo2");
  await renamed("a task renamed: its chat, as its row's named", "Other work", async () => {
    await more("Other work");
    await menuItem("Rename").click();
  }, "Other things");
  await renamed("a task's branch renamed, with no chat there", "third", async () => {
    await more("third");
    await menuItem("Rename").click();
  }, "third two", "third-two");
  await renamed("a chat renamed", "A loose idea", async () => {
    await chatRow("A loose idea").click({ button: "right" });
    await menuItem("Rename").click();
  }, "A looser idea");

  // ---- a new project: its name stays until its row takes its place
  await more("New chat");
  await menuItem("New project").click();
  await menuItem("Local").click();
  await typing();
  await page.keyboard.type("fresh");
  {
    const log = await watch(
      () => ({ input: !!document.querySelector(".tree .row-input"), row: [...document.querySelectorAll(".tree .label.heading")].some((l) => l.textContent === "fresh") }),
      async () => {
        await page.keyboard.press("Enter");
        await page.locator('.tree .label.heading:text-is("fresh")').waitFor({ timeout: 15000 });
      },
    );
    check(values(log).every((v) => v.input || v.row) && values(log).at(-1).row, "a new project's name stays until its row takes its place", values(log));
  }
  // Removing the project shown: the new chat page goes to the first project's at once, not through none.
  await more("fresh");
  await menuItem("Remove").click();
  {
    const first = await page.locator(".tree .label.heading").first().textContent();
    const log = await watch(
      () => document.querySelector(".composer-footer .pill[aria-label=Project] .pill-label")?.textContent ?? null,
      async () => {
        await page.click('.alert button:has-text("Remove")');
        await page.locator('.tree .label.heading:text-is("fresh")').waitFor({ state: "detached", timeout: 15000 });
      },
    );
    check(JSON.stringify(values(log)) === JSON.stringify(["fresh", first]), "removing the project shown goes straight to the first project's new chat", values(log));
  }

  // ---- closing a chat that isn't shown: its row goes with its menu
  await chatRow("Plan the API").locator(".row-main").click();
  await page.locator(".thread .message").first().waitFor();
  await sleep(500);
  await chatRow("A looser idea").click({ button: "right" });
  {
    const log = await watch(
      () => ({ menu: !!document.querySelector("[role=menu]"), row: !!document.querySelector('.tree .row[data-title="A looser idea"]') }),
      () => menuItem("Close").click(),
    );
    check(values(log).every((v) => v.menu || !v.row), "a closed chat's row goes with its menu", values(log));
  }

  // ---- sending from the new chat page: the chat shows with its reply started, its spinner staying put
  await row("New chat").locator(".row-main").click();
  await page.click(".composer-footer .pill[aria-label=Worktree]");
  await page.locator('[role=option]:has-text("feature")').click();
  await page.fill(".new-chat .composer textarea", "Make the first page");
  {
    const log = await watch(
      () => {
        const thread = document.querySelector(".thread");
        const spinner = document.querySelector(".thread .reply-pending");
        return {
          page: !!document.querySelector(".new-chat"),
          // Its page, at once, quiet until the chat's made.
          pending: !!document.querySelector(".page-pending"),
          thread: !!thread,
          stop: !!document.querySelector('.thread-composer button[aria-label="Stop"]'),
          // Its middle: it turns, so its box's edges move.
          spinner: spinner ? Math.round(spinner.getBoundingClientRect().top + spinner.getBoundingClientRect().height / 2) : null,
          text: !!document.querySelector(".thread .reply .markdown"),
        };
      },
      () => page.press(".new-chat .composer textarea", "Enter"),
      2500,
    );
    const shown = values(log).filter((v) => v.thread);
    const spinners = [...new Set(shown.map((v) => v.spinner).filter((y) => y !== null))];
    // The page, then the chat's (at once, quiet until it's made), then the chat: one at a time, never none (nothing drawn
    // between them), and never one again.
    const one = (v) => [v.page, v.pending, v.thread].filter(Boolean).length === 1;
    const which = values(log).map((v) => (v.page ? "page" : v.pending ? "pending" : "chat"));
    const order = which.filter((w, i) => w !== which[i - 1]).join(" ");
    check(
      values(log).every(one) && ["page pending chat", "page chat"].includes(order),
      "a chat sent from the new chat page shows its page at once, then the chat, nothing between",
      values(log).map((v) => ({ page: v.page, pending: v.pending, thread: v.thread })),
    );
    check(shown.length > 0 && shown[0].stop && shown[0].spinner !== null, "a chat sent from the new chat page shows with its reply started", shown.slice(0, 3));
    check(spinners.length === 1 && shown.some((v) => v.text), "its spinner stays put until the reply's text takes its place", values(log));
  }
  await replied();

  // ---- a reply streaming in: at the bottom in every frame, as the chat grows
  {
    await page.evaluate(() => {
      const scroll = document.querySelector(".thread .messages");
      // Made after the app's own: it sees each growth once they've all handled it, as the frame will show it.
      window.__gaps = [];
      window.__late = new ResizeObserver(() => window.__gaps.push(Math.round(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop)));
      window.__late.observe(document.querySelector(".thread .messages-inner"));
    });
    await page.fill(".thread-composer textarea", "And the second page, a longer one");
    await page.press(".thread-composer textarea", "Enter");
    await page.locator('.thread-composer button[aria-label="Stop"]').waitFor();
    await replied();
    const gaps = await page.evaluate(() => {
      window.__late.disconnect();
      return window.__gaps;
    });
    const overflowing = await page.evaluate(() => document.querySelector(".thread .messages").scrollHeight > document.querySelector(".thread .messages").clientHeight);
    check(overflowing && gaps.length > 5 && gaps.every((g) => g <= 2), "a reply streaming in keeps the chat at its bottom in every frame", gaps);
  }

  // ---- a question answered: its card goes straight to its line
  const questions = { questions: [{ question: "Which database should we use?", header: "Database", options: [{ label: "Postgres" }, { label: "SQLite" }] }] };
  await page.fill(".thread-composer textarea", `/tool ask_user_options ${JSON.stringify(questions)}`);
  await page.press(".thread-composer textarea", "Enter");
  await page.locator(".questions").waitFor({ timeout: 15000 });
  await page.locator('.question-option:has-text("SQLite")').click();
  {
    const log = await watch(
      () => {
        const call = [...document.querySelectorAll(".thread .tool-call")].find((c) => c.textContent.includes("Which database"));
        return call ? { card: !!call.querySelector(".questions"), line: call.querySelector(".tool-call-head")?.tagName === "BUTTON", spinning: !!call.querySelector(".tool-call-head .spin") } : null;
      },
      () => page.click('.questions button:has-text("Submit")'),
      2500,
    );
    check(JSON.stringify(values(log)) === JSON.stringify([{ card: true, line: false, spinning: false }, { card: false, line: true, spinning: false }]), "an answered question's card goes straight to its line", values(log));
  }
  await replied();

  // ---- the column beside the chat: the changes colored, the files' tree drawn, files opened, from their first frame. It starts
  // closed: its button opens it, on a new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  const sideView = () => {
    const code = [...document.querySelectorAll(".changes .diff-code")].find((c) => c.textContent.includes("export"));
    return {
      choices: !!document.querySelector(".side-body .side-new"),
      changes: code ? (code.querySelector("span[class*=tok-]") ? "colored" : "plain") : null,
      tree: document.querySelector(".files .file-tree") ? document.querySelectorAll(".files .file-node").length : null,
      editor: document.querySelector(".file-editor .cm-content")?.textContent.slice(0, 20) ?? null,
    };
  };
  {
    const tab = page.locator(".side-tab").first();
    await tab.locator(".side-tab-main").click();
    await page.locator('.side-new-option:has-text("Changes")').waitFor();
    const log = await watch(sideView, async () => {
      await page.click('.side-new-option:has-text("Changes")');
      await page.locator(".changes .diff-code").first().waitFor({ timeout: 15000 });
    });
    // The new tab's choices, then the changes, colored: nothing between.
    check(values(log).every((v) => v.choices || v.changes === "colored") && values(log).at(-1).changes === "colored", "the changes show colored from their first frame", values(log));
  }
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.click('.side-new-option:has-text("Files")');
  await page.locator('.file-node[data-path="src"]').click();
  await page.locator('.file-node[data-path="src/file1.ts"]').click();
  await page.locator(".file-editor .cm-content").waitFor();
  await sleep(500);
  // Each tab, shown again, straight from the other: the files' tree with its file, or the changes colored; never neither, or a part.
  const filesWhole = (v) => v.tree > 0 && v.editor !== null && v.changes === null;
  const changesWhole = (v) => v.changes === "colored" && v.tree === null && v.editor === null;
  {
    const log = await watch(sideView, () => page.locator(".side-tab[data-side-tab=changes] .side-tab-main").click());
    check(values(log).every((v) => filesWhole(v) || changesWhole(v)) && changesWhole(values(log).at(-1)), "the changes show colored from their first frame, shown again", values(log));
  }
  {
    const log = await watch(sideView, () => page.locator(".side-tab[data-side-tab=files] .side-tab-main").click());
    check(values(log).every((v) => filesWhole(v) || changesWhole(v)) && filesWhole(values(log).at(-1)), "the Files tab shows its tree and its file from its first frame", values(log));
  }
  for (const file of ["src/file2.ts", "README.md"]) {
    const log = await watch(sideView, async () => {
      await page.locator(`.file-node[data-path="${file}"]`).click();
      await page.locator(`.file-tab.selected:has-text("${path.basename(file)}")`).waitFor({ timeout: 15000 });
    });
    check(values(log).every((v) => v.editor !== null) && values(log).length === 2, `opening ${file} replaces the file shown at once, never an empty editor`, values(log));
  }

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
