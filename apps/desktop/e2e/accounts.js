// Accounts, end to end, against the local cloud (`supabase start` at the repo's root; Docker running): two people, each
// in their own copy of the app, hidden. Ada, signed out, collaborates with friends: she signs in with a code sent by
// email, which makes her org, its owner; she renames it, and her board shows the org's projects, not Personal's. Grace
// accepts its invite link in the browser, on the join page (apps/join): she signs in there and she's in the org; signed in
// to Dispatch after (Collaborate with friends…), she sees it, not as its owner, and no org's made for her. Ada sees her
// join; Ada resets the link, and the old one stops working; Ada signs out, back to Personal.
// Usage: node e2e/accounts.js (after a build), or SHOTS=<folder> to keep screenshots.
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { browse, joinOnPage, serveJoinPage } = require("./lib/joinPage");

const APP = path.join(__dirname, "..");
const ROOT = path.join(APP, "..", "..");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e", "accounts");
const PATH = ["/opt/homebrew/bin", "/usr/local/bin", "/Applications/Docker.app/Contents/Resources/bin", process.env.PATH].join(":");
const SHOTS = process.env.SHOTS ?? null;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn().catch(() => null);
    if (got) return got;
    await sleep(150);
  }
  return got;
}

// ---- the local cloud's address, key and mailbox
let cloud;
try {
  const env = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, env: { ...process.env, PATH }, stdio: ["ignore", "pipe", "ignore"] }).toString();
  const value = (name) => new RegExp(`^${name}="?([^"\\n]+)"?$`, "m").exec(env)?.[1];
  cloud = { url: value("API_URL"), key: value("PUBLISHABLE_KEY"), mail: value("MAILPIT_URL") };
} catch {
  console.log("FAIL the local cloud isn't running: run `supabase start` at the repo's root, with Docker running");
  process.exit(1);
}

/** The code the cloud emailed to `email`, once it's there. */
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

const git = (cwd, ...args) => execFileSync("git", args, { cwd }).toString();
fs.rmSync(WORK, { recursive: true, force: true });
const repo = (name) => {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  for (const args of [["init", "-qb", "main"], ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "commit", "-qm", "init", "--allow-empty"]]) git(dir, ...args);
  return dir;
};
const HOME_REPO = repo("diary");
const ORG_REPO = repo("acme");

/** A copy of the app as one person: its own data and home. */
async function open(who) {
  const data = path.join(WORK, who, "data");
  const home = path.join(WORK, who, "home");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, DISPATCH_DATA_DIR: data, DISPATCH_SUPABASE_URL: cloud.url, DISPATCH_SUPABASE_KEY: cloud.key };
  const app = await electron.launch({ executablePath: require("electron"), args: [APP, "--hidden", "--mock-ai"], env });
  // LOGS=1 shows what the app says, each line marked with whose app it is.
  if (process.env.LOGS) for (const out of [app.process().stdout, app.process().stderr]) out.on("data", (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `[${who}] `)));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 780));
  const api = (name, ...args) => page.evaluate(([n, a]) => window.dispatch.invoke(n, ...a), [name, args]);
  const menuItems = () => page.locator(".menu .menu-item").allTextContents();
  const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  return { app, page, api, menuItems, shot };
}

/** Signs in on the sign-in dialog showing, with a code emailed to `email`. */
async function signIn(page, email) {
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = await codeFor(email);
  await page.getByLabel("Code").fill(code ?? "");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  return code;
}

(async () => {
  const stamp = Date.now();
  const adaEmail = `ada-${stamp}@example.com`;
  const graceEmail = `grace-${stamp}@example.com`;
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  // ---- Ada, signed out: Personal, its own project
  const ada = await open("ada");
  const accountButton = ada.page.locator(".account-button");
  // The account shown's name, without its mark.
  const shownOf = (page) => page.locator(".account-button .grow").textContent();
  check((await until(async () => (await shownOf(ada.page)) === "Personal")) === true, "the account shown: Personal", await shownOf(ada.page));
  await ada.api("addProject", HOME_REPO);
  check(JSON.stringify((await ada.api("projects")).map((p) => [p.name, p.orgId])) === JSON.stringify([["diary", null]]), "a project added in Personal is Personal's");
  await accountButton.click();
  check(JSON.stringify(await ada.menuItems()) === JSON.stringify(["Personal", "Collaborate with friends…"]), "its menu: Personal, then Collaborate with friends…", await ada.menuItems());

  // ---- collaborating asks her to sign in first; signed in, her org's made, her its owner, and shown
  await ada.page.getByRole("menuitem", { name: "Collaborate with friends…" }).click();
  check(await ada.page.locator(".modal.sign-in").isVisible(), "collaborating, signed out: the sign-in shows");
  check(/^\d{6}$/.test((await signIn(ada.page, adaEmail)) ?? ""), "a six-digit code is emailed, and typed in");
  const orgDialog = ada.page.locator(".modal.org-settings");
  check(!!(await until(() => orgDialog.isVisible())), "signed in, her org's settings show");
  check((await ada.page.locator(".org-title").inputValue()) === `ada-${stamp}'s team`, "the org is named after her: her name's team", await ada.page.locator(".org-title").inputValue());
  const link = await ada.page.locator(".invite-link").textContent();
  check(/^https:\/\/join\.void-dispatch\.com\/[0-9a-f]{32}$/.test(link ?? ""), "its invite link, to send: the join page's", link);
  check(JSON.stringify(await ada.page.locator(".member-row").allTextContents()) === JSON.stringify([`Aada-${stamp}Owner`]), "its members: her, its owner", await ada.page.locator(".member-row").allTextContents());
  await ada.shot("1-ada-org-settings");

  // ---- she renames it where it is; the account shown is it, and its projects are its own
  await ada.page.locator(".org-title").fill("Acme Friends");
  await ada.page.locator(".org-title").press("Enter");
  check((await until(async () => (await shownOf(ada.page)) === "Acme Friends")) === true, "renamed, the account shown says so", await shownOf(ada.page));
  await ada.page.keyboard.press("Escape");
  check(JSON.stringify(await ada.api("projects")) === "[]", "the org shown, Personal's projects don't show");
  const orgProject = await ada.api("addProject", ORG_REPO);
  const [org] = (await ada.api("account")).orgs;
  check(orgProject.orgId === org.id && JSON.stringify((await ada.api("projects")).map((p) => p.name)) === JSON.stringify(["acme"]), "a project added with the org shown is the org's", orgProject);
  await accountButton.click();
  const adaMenu = await ada.menuItems();
  check(JSON.stringify(adaMenu) === JSON.stringify(["Personal", "Acme FriendsOwner", "Collaborate with friends…"]), "the menu: Personal, her org marked Owner, then Collaborate with friends…", adaMenu);
  await ada.shot("2-ada-account-menu");
  await ada.page.keyboard.press("Escape");

  // ---- From Personal, Collaborate with friends… opens her org, shown, and makes no other
  await accountButton.click();
  await ada.page.getByRole("menuitem", { name: "Personal" }).click();
  await until(async () => (await shownOf(ada.page)) === "Personal");
  await accountButton.click();
  await ada.page.getByRole("menuitem", { name: "Collaborate with friends…" }).click();
  check((await until(() => orgDialog.isVisible())) === true && (await until(async () => (await shownOf(ada.page)) === "Acme Friends")) === true, "from Personal, Collaborate with friends… opens her org, shown", await shownOf(ada.page));
  check((await ada.api("account")).orgs.length === 1, "and makes no other org", (await ada.api("account")).orgs.length);
  await ada.page.keyboard.press("Escape");

  // ---- Grace accepts the invite link in the browser, on the join page: she signs in there, and she's in the org. Signed
  // in to Dispatch after (Collaborate with friends…), she sees it, not as its owner, and no org's made for her. Ada, its
  // settings open, sees her join.
  await accountButton.click();
  await ada.page.getByRole("menuitem", { name: "Collaborate with friends…" }).click();
  await until(() => orgDialog.isVisible());
  const joinPage = await serveJoinPage(cloud);
  const token = (link ?? "").split("/").at(-1);
  const grace = await open("grace");
  await until(async () => (await shownOf(grace.page)) === "Personal");
  const notInvite = await browse(grace.app, `${joinPage.address}/not-an-invite`);
  check((await until(() => notInvite.locator("h1").textContent())) === "This isn't an invite link", "a link that's no invite link: the join page says so", await notInvite.locator("h1").textContent());
  await notInvite.close();
  const browser = await browse(grace.app, `${joinPage.address}/${token}`);
  check((await until(() => browser.getByLabel("Email").isVisible())) === true && (await browser.locator("h1").textContent()) === "Join an org on Dispatch", "the invite link opens the join page, to sign in on", await browser.locator("h1").textContent());
  if (SHOTS) await browser.screenshot({ path: path.join(SHOTS, "3-join-page.png") });
  await joinOnPage(browser, graceEmail, codeFor);
  const joined = await until(async () => {
    const title = await browser.locator("h1").textContent();
    return title?.startsWith("You're in") ? title : null;
  });
  check(joined === "You're in Acme Friends", "signed in on it, she's in the org", joined);
  check(((await browser.locator("#note").textContent()) ?? "").includes(`Joined as ${graceEmail}.`), "it says who she joined as", await browser.locator("#note").textContent());
  if (SHOTS) await browser.screenshot({ path: path.join(SHOTS, "4-join-page-joined.png") });
  await browser.close();
  check((await grace.api("account")).person === null, "the browser's sign-in isn't Dispatch's: she's still signed out there");
  await grace.page.locator(".account-button").click();
  check(JSON.stringify(await grace.menuItems()) === JSON.stringify(["Personal", "Collaborate with friends…"]), "her menu, signed out: Personal, then Collaborate with friends…", await grace.menuItems());
  await grace.page.getByRole("menuitem", { name: "Collaborate with friends…" }).click();
  await signIn(grace.page, graceEmail);
  const graceDialog = grace.page.locator(".modal.org-settings");
  check(!!(await until(() => graceDialog.isVisible())), "signed in to Dispatch, the org she joined shows its settings");
  check((await until(async () => (await shownOf(grace.page)) === "Acme Friends")) === true, "and it's the account shown", await shownOf(grace.page));
  check(JSON.stringify((await grace.api("account")).orgs.map((o) => o.name)) === JSON.stringify(["Acme Friends"]), "no org's made for her", (await grace.api("account")).orgs);
  check((await grace.page.locator(".org-title").count()) === 0 && (await graceDialog.getByRole("button", { name: "Reset" }).count()) === 0, "not its owner: she can't rename it or reset its link");
  check((await until(async () => (await grace.page.locator(".member-row").count()) === 2)) === true, "its members: Ada and her", await grace.page.locator(".member-row").allTextContents());
  await grace.shot("5-grace-org-settings");
  await grace.page.keyboard.press("Escape");
  await grace.page.locator(".account-button").click();
  check(JSON.stringify(await grace.menuItems()) === JSON.stringify(["Personal", "Acme Friends", "Collaborate with friends…"]), "her menu: the org, not marked Owner", await grace.menuItems());
  await grace.page.keyboard.press("Escape");

  // ---- Ada saw her join, live; she resets the link, and the old one stops working
  // Live, as the cloud tells her app: allowed longer, as the tests beside it can keep the machine busy.
  check((await until(async () => (await ada.page.locator(".member-row").count()) === 2, 30000)) === true, "Ada, its settings open, sees Grace join", await ada.page.locator(".member-row").allTextContents());
  await orgDialog.getByRole("button", { name: "Reset" }).click();
  await ada.page.locator(".modal.confirm .button.danger").click();
  check(!!(await until(async () => (await ada.page.locator(".invite-link").textContent()) !== link)), "reset, the invite link's a new one");
  await ada.page.keyboard.press("Escape");
  const stale = await browse(grace.app, `${joinPage.address}/${token}`);
  await joinOnPage(stale, `lin-${stamp}@example.com`, codeFor);
  const refused = await until(() => stale.locator(".problem").textContent());
  check((refused ?? "").includes("This invite link doesn't work anymore."), "the old link stops working", refused);
  await stale.close();
  joinPage.stop();

  // ---- Ada signs out: Personal, and its projects, again
  await ada.page.locator(".sidebar-row", { hasText: "Settings" }).click();
  await ada.page.locator(".modal.app-settings").getByRole("button", { name: "Sign out" }).click();
  check((await until(async () => (await shownOf(ada.page)) === "Personal")) === true, "signed out: Personal shows", await shownOf(ada.page));
  check(JSON.stringify((await ada.api("projects")).map((p) => p.name)) === JSON.stringify(["diary"]), "and its projects", await ada.api("projects"));

  // ---- GitHub or Google: the browser (here, a stand-in) comes back to an address on this Mac, with what happened
  await ada.app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  const openedAt = (i) => until(async () => (await ada.app.evaluate(() => globalThis.opened))[i]);
  const backOf = (url) => new URL(url ?? "http://x").searchParams.get("redirect_to") ?? "";
  const first = ada.api("signInWith", "github").then(() => "done", String);
  const firstBack = backOf(await openedAt(0));
  check(/^http:\/\/127\.0\.0\.1:\d+\/auth$/.test(firstBack), "GitHub's sign-in opens in the browser, to come back to this Mac", firstBack);
  const second = ada.api("signInWith", "google").then(() => "done", String);
  const secondBack = backOf(await openedAt(1));
  check((await first) === "done" && (await fetch(firstBack).then(() => "open", () => "closed")) === "closed", "started again, the first one's dropped quietly, its address closed");
  const tab = await (await fetch(`${secondBack}?error=access_denied&error_description=${encodeURIComponent("The user denied access")}`)).text();
  check(tab.includes("go back to Dispatch"), "the browser's tab, come back, says to go back to Dispatch", tab);
  check((await second).includes("The user denied access"), "what went wrong shows", await second);

  await ada.app.close();
  await grace.app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
