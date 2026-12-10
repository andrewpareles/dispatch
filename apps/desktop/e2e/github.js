// GitHub: the app is the page to sign in on until there's an account, signing in through the GitHub CLI (a code to enter
// on GitHub's page, copied and the page opened, then approved there; Cancel stops it), git then signing in with it too; and a
// new project made as a private repository on it (New project's New GitHub Repo), in a folder of its name where new
// projects go (Settings › New projects: the default, or one chosen), its first commit pushed, its row and page there at once
// meanwhile, with no spinner. A folder there already, or GitHub refusing, says so, and leaves nothing made. Replies come from the mock model (--mock-ai); a stand-in GitHub CLI, first on
// PATH, plays GitHub, with a bare repository for each one made.
// Settings › New projects disconnects GitHub (the CLI signed out), and signing in again reconnects it.
// Usage: node e2e/github.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "github");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const GH = path.join(WORK, "gh"); // what the stand-in GitHub CLI knows: signed in, approved, what it was asked
const REMOTES = path.join(WORK, "remotes"); // its repositories, bare
const HOME = path.join(WORK, "home");
const CHOSEN = path.join(WORK, "Code"); // another folder for new projects, chosen in Settings
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const until = async (test, ms = 10000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await sleep(100);
  }
  return false;
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, GH, REMOTES, HOME, CHOSEN, OUT]) fs.mkdirSync(dir, { recursive: true });
// Past the first run's Welcome (an email given), so what shows first is the page to sign in to GitHub on.
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
// GitHub, standing in: signed out until a sign-in is approved (the file "approved"), then as octo. A repository made is a bare
// one of its name, the folder's origin, to push to; one named Taken, GitHub refuses; Unpushable's origin isn't there to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh
S="${GH}"
echo "$*" >> "$S/calls"
case "$1 $2" in
  "auth token") if [ -f "$S/signed-in" ]; then echo gho_standin; else echo "You are not logged into any GitHub hosts." >&2; exit 1; fi ;;
  "config get") if [ -f "$S/signed-in" ]; then echo octo; else exit 1; fi ;;
  "auth login")
    echo "! First copy your one-time code: WDJB-MJHT" >&2
    echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
    while [ ! -f "$S/approved" ]; do sleep 0.1; done
    touch "$S/signed-in"
    echo "Authentication complete." >&2 ;;
  "auth setup-git") touch "$S/setup-git" ;;
  "auth logout") rm -f "$S/signed-in" "$S/approved" ;;
  "api user") echo '{"login":"octo","id":7,"name":"Octo Cat"}' ;;
  "repo create")
    sleep 0.8
    if [ "$3" = "Taken" ]; then echo "GraphQL: Name already exists on this account (createRepository)" >&2; exit 1; fi
    if [ "$3" = "Unpushable" ]; then git remote add origin "${REMOTES}/gone.git"; exit; fi
    git init -q --bare "${REMOTES}/$3.git" && git remote add origin "${REMOTES}/$3.git" ;;
  *) echo '[]' ;;
esac
`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const calls = () => (fs.existsSync(path.join(GH, "calls")) ? fs.readFileSync(path.join(GH, "calls"), "utf8").trim().split("\n") : []);
const projects = () => (fs.existsSync(path.join(DATA, "projects.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")) : []);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();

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
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  // Opening a page in the browser, and copying, as they'd be done: noted here instead.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      globalThis.opened = url;
    };
  });
  const stubClipboard = () =>
    page.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        window.copied = text;
      };
    });

  // ---- signed out: the page to sign in on, in place of the app
  const signIn = page.locator(".sign-in");
  await signIn.waitFor({ timeout: 15000 });
  check(
    (await page.locator(".sidebar").count()) === 0 &&
      (await signIn.locator("h1").textContent()) === "Sign in to GitHub" &&
      (await signIn.getByRole("button", { name: "Sign in with GitHub" }).isVisible()),
    "signed out of GitHub, the app is the page to sign in on: Sign in to GitHub, and its button",
    await signIn.textContent(),
  );
  await shot("signed-out");

  // ---- signing in: the code to enter on GitHub's page; its button copies it and opens the page
  await signIn.getByRole("button", { name: "Sign in with GitHub" }).click();
  await signIn.locator(".sign-in-code").waitFor({ timeout: 10000 });
  await stubClipboard();
  const coded = { code: await signIn.locator(".sign-in-code").textContent(), waiting: await signIn.locator(".sign-in-waiting").textContent() };
  await signIn.getByRole("button", { name: "Copy code and open GitHub" }).click();
  await sleep(300);
  const handed = { copied: await page.evaluate(() => window.copied), opened: await app.evaluate(() => globalThis.opened) };
  check(
    coded.code === "WDJB-MJHT" && coded.waiting.includes("Waiting for you to approve it") && handed.copied === "WDJB-MJHT" && handed.opened === "https://github.com/login/device",
    "signing in shows the code to enter on GitHub, waiting for it to be approved; its button copies the code and opens GitHub's page for it",
    { coded, handed },
  );
  await shot("code");

  // ---- Cancel: back to the start, nothing wrong said
  await signIn.getByRole("button", { name: "Cancel" }).click();
  await signIn.getByRole("button", { name: "Sign in with GitHub" }).waitFor({ timeout: 5000 });
  await sleep(300);
  check((await page.locator('.error-popup[data-state="open"]').count()) === 0 && !fs.existsSync(path.join(GH, "signed-in")), "Cancel stops it: back to Sign in with GitHub, no error (no popup), still signed out");

  // ---- approved: the app, with git signed in too
  await signIn.getByRole("button", { name: "Sign in with GitHub" }).click();
  await signIn.locator(".sign-in-code").waitFor({ timeout: 10000 });
  fs.writeFileSync(path.join(GH, "approved"), "");
  await page.locator(".sidebar").waitFor({ timeout: 15000 });
  check(
    (await signIn.count()) === 0 && fs.existsSync(path.join(GH, "setup-git")) && calls().some((c) => c.startsWith("auth login --hostname github.com --git-protocol https --web")),
    "approved on GitHub, the app shows, and git signs in to GitHub with the account too",
    calls(),
  );

  // ---- Settings › New projects: named in its divider, its rows undivided: where new projects go (by default, for data of its own as here, a
  // folder in it), where new worktrees go, and the GitHub account
  const settings = page.locator(".page.settings");
  const active = page.locator('.settings-section[data-state="active"]');
  const openProjects = async () => {
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    await settings.waitFor();
    await page.locator(".page.settings .settings-nav-item", { hasText: /^New projects$/ }).click();
    await until(async () => (await active.getAttribute("data-section")) === "projects", 3000);
  };
  await openProjects();
  const row = (label) => active.locator(".setting", { has: page.locator(`.setting-label:text-is("${label}")`) });
  const shown = async () => ({
    title: await active.locator(".divider").textContent(),
    labels: await active.locator(".setting-label").allTextContents(),
    name: await row("New project folder").locator(".folder-name").textContent(),
    path: await row("New project folder").locator(".folder-path").textContent(),
    worktrees: await row("New worktree folder").locator(".folder-name").textContent(),
    account: await row("GitHub").locator(".setting-value").textContent(),
    reset: await row("New project folder").getByRole("button", { name: "Reset" }).count(),
    lines: await active.evaluate((el) => [...el.querySelectorAll(".setting")].filter((r) => getComputedStyle(r).borderTopWidth !== "0px").length),
  });
  const before = await shown();
  check(
    before.title === "New projects" && same(before.labels, ["New project folder", "New worktree folder", "GitHub"]) && before.lines === 0 &&
      before.name === "projects" && before.path === path.join(DATA, "projects") && before.worktrees === "worktrees" && before.account === "octo" && before.reset === 0,
    "Settings › New projects, named in its divider, its rows undivided: the new project folder (the default: for data of its own, as the tests have, a folder in it), the new worktree folder, and the GitHub account",
    before,
  );
  await shot("settings");
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, CHOSEN);
  await row("New project folder").getByRole("button", { name: "Choose folder…" }).click();
  await until(async () => (await row("New project folder").locator(".folder-path").textContent()) === CHOSEN, 3000);
  const after = await shown();
  check(after.name === "Code" && after.path === CHOSEN && after.reset === 1, "Choose folder…: another, with Reset to go back", after);

  // ---- Disconnect: asked first; then the GitHub CLI's signed out, and the app's the page to sign in on again
  await row("GitHub").getByRole("button", { name: "Disconnect" }).click();
  const asked = page.getByRole("alertdialog");
  await asked.waitFor({ timeout: 5000 });
  const question = { title: await asked.locator(".alert-title").textContent(), action: await asked.getByRole("button", { name: "Disconnect" }).count() };
  await asked.getByRole("button", { name: "Disconnect" }).click();
  await signIn.waitFor({ timeout: 10000 });
  check(
    question.title === "Disconnect GitHub?" && question.action === 1 && calls().some((c) => c === "auth logout --hostname github.com --user octo") && (await page.locator(".sidebar").count()) === 0,
    "Disconnect asks first; then the GitHub CLI's signed out, and the app's the page to sign in on",
    { question, calls: calls().slice(-3) },
  );
  // Signed in again: the app, as it was, with Settings shut.
  await signIn.getByRole("button", { name: "Sign in with GitHub" }).click();
  await signIn.locator(".sign-in-code").waitFor({ timeout: 10000 });
  fs.writeFileSync(path.join(GH, "approved"), "");
  await page.locator(".sidebar").waitFor({ timeout: 15000 });
  await sleep(300);
  check(
    (await signIn.count()) === 0 && fs.existsSync(path.join(GH, "signed-in")) && (await settings.count()) === 0,
    "and signing in again brings the app back, Settings shut",
  );

  // ---- a new project: a folder of its name there, its README committed, a private repository of the name on GitHub, pushed
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const newProject = async (name) => {
    await page.locator(".sidebar-bottom .row-main", { hasText: "New project" }).click();
    await page.getByRole("menuitem", { name: "New GitHub Repo" }).click();
    await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  };
  await newProject("Hello World");
  // There at once, while it's made: its row, as a project's, with no spinner, and its page, named for it.
  const atOnce = await page
    .waitForFunction(
      (name) =>
        [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === name) &&
        document.querySelectorAll(".tree .spin, .tree .row-input").length === 0 &&
        document.querySelector(".page-pending .bar-title, .kanban .bar-title")?.textContent === `Project ${name}`,
      "Hello World",
      { timeout: 1000 },
    )
    .then(() => true, () => false);
  await projectRow("Hello World").waitFor({ timeout: 15000 });
  // Then it's made: its Kanban shows.
  await page.waitForFunction(() => document.querySelector(".kanban .bar-title")?.textContent === "Project Hello World", null, { timeout: 15000 });
  const folder = path.join(CHOSEN, "Hello-World");
  const made = {
    saved: projects().find((p) => p.name === "Hello World")?.path,
    readme: fs.existsSync(path.join(folder, "README.md")) ? fs.readFileSync(path.join(folder, "README.md"), "utf8") : null,
    log: fs.existsSync(folder) ? git(folder, "log", "--format=%s") : null,
    branch: fs.existsSync(folder) ? git(folder, "branch", "--show-current") : null,
    origin: fs.existsSync(folder) ? git(folder, "remote", "get-url", "origin") : null,
    pushed: fs.existsSync(path.join(REMOTES, "Hello-World.git")) ? git(REMOTES, "--git-dir", "Hello-World.git", "log", "--format=%s", "main") : null,
    asked: calls().find((c) => c.startsWith("repo create")),
    kanban: await page.locator(".kanban .bar-title").textContent(),
  };
  check(atOnce, "made, it's there at once: its row, as a project's, with no spinner, and its page, named for it");
  check(
    made.saved === folder && made.readme === "# Hello World\n" && made.log === "Initial commit" && made.branch === "main" && made.kanban === "Project Hello World",
    "New project: a folder of its name (as a repository's: Hello-World) in the folder chosen, a git repository on main with its README committed, and its Kanban shown",
    made,
  );
  check(
    made.asked === "repo create Hello-World --private --source . --remote origin" && made.origin === path.join(REMOTES, "Hello-World.git") && made.pushed === "Initial commit",
    "and a private repository of that name on GitHub, its origin, its first commit pushed there",
    made,
  );
  await shot("made");

  // ---- the same name again: there's a folder of it already; said so, in a popup, and nothing made
  const failure = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "That didn’t work" }) });
  /** What the popup saying it didn't work says (docs/design.md, Error popup), once it shows; then it's closed, by its ×. */
  const saidSo = async () => {
    await failure.waitFor({ timeout: 15000 });
    const said = await failure.locator(".error-popup-message").textContent();
    await failure.locator(".error-popup-close").click();
    await failure.waitFor({ state: "detached" });
    return said;
  };
  const refused = async (name) => {
    const count = projects().length;
    const asked = calls().filter((c) => c.startsWith("repo create")).length;
    await newProject(name);
    const said = await saidSo();
    return { said, saved: projects().length === count, asked: calls().filter((c) => c.startsWith("repo create")).length - asked, input: await page.locator(".tree .row-input").count() };
  };
  const again = await refused("Hello World");
  check(again.said === `There’s already a folder at ${folder}.` && again.saved && again.asked === 0 && again.input === 0, "a name whose folder's there already: it says so, and nothing's made or asked of GitHub", again);

  // ---- GitHub refusing (a repository of the name already there): what it said, and the folder gone again
  const taken = await refused("Taken");
  check(
    taken.said.includes("Name already exists on this account") && taken.saved && taken.asked === 1 && !fs.existsSync(path.join(CHOSEN, "Taken")),
    "GitHub refusing the repository: what it said, nothing saved, and the folder made for it gone again",
    { ...taken, folder: fs.existsSync(path.join(CHOSEN, "Taken")) },
  );

  // ---- made on GitHub, but its first commit not pushed: it's kept (to push from later), and that's said
  await newProject("Unpushable");
  const unpushed = {
    said: await saidSo(),
    saved: projects().find((p) => p.name === "Unpushable")?.path,
    origin: git(path.join(CHOSEN, "Unpushable"), "remote", "get-url", "origin"),
  };
  check(
    unpushed.said.startsWith("It’s made, and on GitHub, but pushing its first commit there didn’t work:") && unpushed.saved === path.join(CHOSEN, "Unpushable") && (await projectRow("Unpushable").count()) === 1,
    "made on GitHub but its first commit not pushed: the project's kept, its folder and origin with it, and that's said",
    unpushed,
  );

  // The two it was refused, and the one it couldn't push, reported as such (the last as an error shown); nothing else.
  check(logs.length === 3 && logs.every((l) => /project:create|pushing its first commit/.test(l)), "no other errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
