// An org's shared work, end to end, against the local cloud (`supabase start` at the repo's root; Docker running): two
// people in their own copies of the app, hidden. Ada makes an org, adds a project of hers to it (her clone of a repo)
// and a task. Grace joins, on the join page in her browser: the project's on her sidebar, not on her Mac (Locate…); Ada's task is on her board, its spec
// with it, read-only: no box to write to it, no menu, and the app refuses her changes. Ada starts it: Grace sees it
// working, then its manager's chat as Ada's agent replies. Grace's own task, a skill she adds and Ada's change to the
// project's settings reach the other's app; and Grace's task is read-only to Ada.
// Usage: node e2e/sharing.js (after a build), LOGS=1 to show what the apps say, SHOTS=<folder> to keep screenshots.
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { browse, joinOnPage, serveJoinPage } = require("./lib/joinPage");

const APP = path.join(__dirname, "..");
const ROOT = path.join(APP, "..", "..");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e", "sharing");
const PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/Applications/Docker.app/Contents/Resources/bin", process.env.PATH].join(":");
const SHOTS = process.env.SHOTS ?? null;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn().catch(() => null);
    if (got) return got;
    await sleep(200);
  }
  return got;
}

let cloud;
try {
  const env = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, env: { ...process.env, PATH }, stdio: ["ignore", "pipe", "ignore"] }).toString();
  const value = (name) => new RegExp(`^${name}="?([^"\\n]+)"?$`, "m").exec(env)?.[1];
  cloud = { url: value("API_URL"), key: value("PUBLISHABLE_KEY"), mail: value("MAILPIT_URL") };
} catch {
  console.log("FAIL the local cloud isn't running: run `supabase start` at the repo's root, with Docker running");
  process.exit(1);
}

async function codeFor(email) {
  return until(async () => {
    const found = await (await fetch(`${cloud.mail}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json();
    const id = found.messages?.[0]?.ID;
    if (!id) return null;
    const message = await (await fetch(`${cloud.mail}/api/v1/message/${id}`)).json();
    // Read, it's gone: the next code sent to the same email is the next email.
    await fetch(`${cloud.mail}/api/v1/messages`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ IDs: [id] }) });
    return /\b(\d{6})\b/.exec(message.Text ?? message.HTML ?? "")?.[1] ?? null;
  });
}

// ---- a repo on a remote; Ada's clone of it, which she shares. Grace has none.
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: gitEnv }).toString();
const REMOTE = path.join(WORK, "remote.git");
const CLONE = path.join(WORK, "ada-clone", "acme");
git(WORK, "init", "-q", "--bare", "-b", "main", REMOTE);
fs.mkdirSync(CLONE, { recursive: true });
fs.writeFileSync(path.join(CLONE, "README.md"), "# Acme\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", REMOTE], ["push", "-q", "-u", "origin", "main"]]) git(CLONE, ...args);

async function open(who) {
  const data = path.join(WORK, who, "data");
  const home = path.join(WORK, who, "home");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  // Commands and edits run without asking (the mock agent's sleep, below).
  fs.writeFileSync(path.join(data, "app.json"), JSON.stringify({ model: null, autoApprove: true, theme: "light" }));
  const env = { ...gitEnv, HOME: home, DISPATCH_DATA_DIR: data, DISPATCH_SUPABASE_URL: cloud.url, DISPATCH_SUPABASE_KEY: cloud.key };
  const app = await electron.launch({ executablePath: require("electron"), args: [APP, "--hidden", "--mock-ai"], env });
  if (process.env.LOGS) for (const out of [app.process().stdout, app.process().stderr]) out.on("data", (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `[${who}] `)));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 780));
  const api = (name, ...args) => page.evaluate(([n, a]) => window.dispatch.invoke(n, ...a), [name, args]);
  const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const email = `${who}-${Date.now()}@example.com`;
  await api("sendCode", email);
  await api("signIn", email, await codeFor(email));
  const name = await until(async () => (await api("account"))?.person?.name);
  return { app, page, api, shot, name, email };
}

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  // ---- Ada: an org, her clone in it, and a task (whose spec, to the mock agent, is a few steps)
  const ada = await open("ada");
  const orgId = await ada.api("createOrg");
  const project = await ada.api("addProject", CLONE);
  check(project.orgId === orgId, "Ada's project is her org's");
  const spec = "Write the changelog\n/bash sleep 4\nNote the date";
  const taskId = await ada.api("createTask", project.id, { spec });
  const task = (await ada.api("board", project.id)).tasks.find((t) => t.id === taskId);
  check(task?.person === ada.name, "her task is hers", task?.person);
  const { link } = (await ada.api("account")).orgs[0];

  // ---- Grace joins, on the join page in her browser, and shows the org: the project's on her sidebar, not on her Mac;
  // Ada's task on her board, read-only
  const grace = await open("grace");
  const joinPage = await serveJoinPage(cloud);
  const browser = await browse(grace.app, `${joinPage.address}/${link.split("/").at(-1)}`);
  await joinOnPage(browser, grace.email, codeFor);
  check((await until(async () => (await grace.api("account")).orgs.some((o) => o.id === orgId))) === true, "Grace joins on the join page, and her Dispatch has the org");
  await browser.close();
  joinPage.stop();
  await grace.api("pickAccount", orgId);
  check((await until(async () => (await grace.api("account")).current === orgId)) === true, "she shows it");
  const shared = await until(async () => (await grace.api("projects")).find((p) => p.id === project.id));
  check(shared?.path === "" && shared.orgId === orgId, "the project's on her sidebar, not on her Mac", shared);
  const board = await until(async () => {
    const b = await grace.api("board", project.id);
    return b.tasks.some((t) => t.id === taskId) ? b : null;
  });
  check(board?.tasks.find((t) => t.id === taskId)?.person === ada.name && board.org === orgId && board.me === grace.name, "Ada's task is on her board, Ada's", board && { person: board.tasks[0]?.person, org: board.org, me: board.me });
  check(JSON.stringify(board?.people) === JSON.stringify([grace.name, ada.name]), "the people to give tasks to: the org's members, her first", board?.people);
  check((await until(async () => (await grace.api("spec", taskId)) === spec)) === true, "its spec with it", await grace.api("spec", taskId));
  const locate = grace.page.locator(".locate");
  check(!!(await until(() => locate.isVisible())) && (await locate.getByRole("button", { name: "Locate…" }).count()) === 1, "the board says it isn't on this Mac, with Locate…");
  const row = grace.page.locator(`.task-row[data-task="${taskId}"]`);
  await until(() => row.isVisible());
  check((await row.locator(".row-more").count()) === 0 && (await row.locator(".icon-button").first().isDisabled()), "its row: no menu, its importance not hers to change");
  const refused = await grace.api("updateTask", taskId, { title: "Hijacked" }).then(() => "allowed", (error) => String(error));
  check(refused.includes("another person's task"), "the app refuses her changes to it", refused);
  await row.locator(".title").click();
  const theirs = grace.page.locator(".composer.theirs");
  check((await until(async () => (await theirs.textContent()) === `${ada.name}'s task`)) === true, "opened: no box to write to it, but whose it is", await theirs.textContent().catch(() => null));
  check(await grace.page.locator(".spec-note textarea").evaluate((el) => el.readOnly), "its spec, read-only");
  await grace.shot("1-grace-reads-adas-task");

  // ---- Ada starts it: Grace sees it working, then its manager's chat, as Ada's agent replies
  await ada.api("startTask", taskId, "");
  const manager = await until(async () => (await grace.api("board", project.id)).tasks.find((t) => t.id === taskId)?.manager);
  check(!!manager, "started, it has a manager on Grace's board too");
  check(!!(await until(async () => (await grace.api("live")).replying.includes(manager))), "while Ada's agent works, Grace sees it working");
  check((await until(async () => (await row.getAttribute("data-status")) === "working", 8000)) === true, "on her board, Working while it works", await row.getAttribute("data-status"));
  const replied = await until(async () => {
    const chat = await grace.api("chat", manager);
    return chat?.messages.some((m) => m.role === "agent" && m.parts.some((p) => p.type === "text" && p.text.includes("Mock got: Note the date"))) ? chat : null;
  }, 40000);
  check(!!replied, "Grace sees Ada's agent's reply, as it comes", replied?.messages.length);
  check(!!(await until(async () => (await grace.page.locator(".messages").textContent())?.includes("Mock got: Note the date"))), "in her window too");
  check((await grace.page.locator(".strip .open-in").count()) === 0 && (await grace.page.locator(".strip").getByRole("button", { name: "Changes" }).count()) === 0, "its worktree's on Ada's Mac: no open button, no Changes");
  await grace.shot("2-grace-sees-the-reply");

  // ---- Grace's own task, a skill she adds, Ada's change to its settings: each reaches the other's app
  const hers = await grace.api("createTask", project.id, { spec: "Fix the footer" });
  const onAdas = await until(async () => (await ada.api("board", project.id)).tasks.find((t) => t.id === hers));
  check(onAdas?.person === grace.name, "Grace's task is on Ada's board, Grace's", onAdas?.person);
  await grace.api("newDoc", project.id, "skill");
  check(!!(await until(async () => (await ada.api("board", project.id)).skills.some((s) => s.name === "New skill"))), "a skill Grace adds is Ada's project's too");
  await ada.api("saveSettings", project.id, { rounds: 7 });
  check(!!(await until(async () => (await grace.api("board", project.id)).settings.rounds === 7)), "Ada's change to its settings reaches Grace");
  const refusedAda = await ada.api("deleteTask", hers).then(() => "allowed", (error) => String(error));
  check(refusedAda.includes("another person's task"), "Grace's task is read-only to Ada", refusedAda);

  // ---- Grace in Personal: the org's project isn't there
  await grace.api("pickAccount", null);
  check(JSON.stringify(await grace.api("projects")) === "[]", "in Personal, the org's project doesn't show");

  await ada.app.close();
  await grace.app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
