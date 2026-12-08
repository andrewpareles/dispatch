// Getting started, in the built app, hidden, with a mock model (--mock-ai), whose account is a stand-in for Supabase
// (account.ts: fake-account.json, the emailed code 123456, the password "wrong" wrong). With nothing set up, it shows instead
// of the app, in the dark theme whatever the one chosen: a column 360 wide in the window's middle, the Braille cube (in the
// dark theme's ink), "Welcome to Dispatch", its words, then logging in: the email and the password (Forgot password? at its
// name's right), Continue, "or", Continue with Google, and Sign up in the line under them. A wrong password says so, in the
// error note's own words. Sign up: a new account's email is confirmed with the code emailed (its Back, back to Sign up; a
// wrong code says so), then, GitHub signed in already, usage data: Not now turns on Privacy mode, and the app opens, in its
// own theme again, the account keeping the choice and this computer. Opened again, straight in. Settings › Account signs
// out, back to it; signing up with that email again says to log in; Google signs in at once. Google, waiting in the browser:
// Cancel goes back to where it came from, quietly; Google failing goes back, saying so. A forgotten password is chosen anew
// with a code (each one's Back, back a view). Signed out of GitHub, its step comes after signing in. And someone who used the
// app before (projects on file) goes straight in. Step 3, AI connections, where the app has it, is gone past with nothing
// brought over. Usage: node e2e/welcome.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "dispatch-e2e");
const WORK = path.join(TMP, "welcome");
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, signed in
const NO_GITHUB = path.join(WORK, "bin-signed-out"); // and one signed out
const FRESH = path.join(WORK, "fresh");
const SIGNED_OUT = path.join(WORK, "github-signed-out");
const GOOGLE = path.join(WORK, "google");
const USED = path.join(WORK, "used");
const OUT = path.join(TMP, "shots");
const EMAIL = "someone@example.com";
const LOG_IN = "Log in to start working with specs, swarms, and dispatch agents";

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

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [FRESH, SIGNED_OUT, GOOGLE, USED, OUT, BIN, NO_GITHUB]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(NO_GITHUB, "gh"), '#!/bin/sh\ncase "$1 $2" in\n  "auth token") exit 1 ;;\nesac\necho \'[]\'\n', { mode: 0o755 });
// Someone who used the app before: a project on file.
fs.writeFileSync(path.join(USED, "projects.json"), JSON.stringify([{ id: "p-blog", name: "blog" }]));

// `google`: the stand-in Google's way (DISPATCH_FAKE_GOOGLE): "wait", in the browser till it's cancelled; "fail".
const launch = async (data, { bin = BIN, google } = {}) => {
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DISPATCH_DATA_DIR: data };
  if (google) env.DISPATCH_FAKE_GOOGLE = google;
  else delete env.DISPATCH_FAKE_GOOGLE;
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env });
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  return { app, page, logs };
};
const shot = async (app, name) => {
  if (!PREFIX) return;
  await sleep(300);
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
};
const shown = (page) => until(() => page.evaluate(() => (document.querySelector(".welcome") ? "welcome" : document.querySelector(".sidebar") ? "app" : null)), 15000);
const title = (page) => page.evaluate(() => document.querySelector(".welcome h1")?.innerText.replace(/\s+/g, " ") ?? null);
const titled = (page, text) => until(async () => (await title(page)) === text);
// A step's words: the column's own paragraph, under its title.
const words = (page) => page.evaluate(() => document.querySelector(".welcome-copy > p:not([class])")?.innerText ?? null);
// The line of what else a step offers, under the rest.
const footer = (page) => page.evaluate(() => document.querySelector(".welcome-footer")?.innerText.replace(/\s+/g, " ") ?? null);
const buttons = (page) => page.evaluate(() => [...document.querySelectorAll(".welcome button")].map((b) => b.innerText.trim()));
const error = (page) => until(() => page.evaluate(() => document.querySelector(".welcome .error-note")?.innerText ?? null), 5000);
const noted = (page) => page.locator(".welcome .error-note").count();
const fake = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "fake-account.json"), "utf8"));
const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "analytics.json"), "utf8"));
const button = (page, name) => page.locator(".welcome").getByRole("button", { name, exact: true });
const field = (page, name) => page.locator(".welcome").getByLabel(name, { exact: true });
const waiting = (page) => page.locator(".welcome .welcome-waiting").count();
// Step 3, AI connections (plugins/ConnectStep.tsx), where the app has it: gone past with nothing brought over, to the step
// titled `next`.
const pastConnections = async (page, next) => {
  const at = await until(() => page.evaluate((next) => (document.querySelector(".welcome-connections") ? "connections" : document.querySelector(".welcome-copy > h1")?.innerText.replace(/\s+/g, " ") === next ? "next" : null), next));
  if (at !== "connections") return;
  const step = page.locator(".welcome-connections");
  const ticked = step.locator('[role="checkbox"][aria-checked="true"], input[type="checkbox"]:checked');
  for (let i = 0; i < 50 && (await ticked.count()) > 0; i++) await ticked.first().click();
  await step.getByRole("button", { name: "Continue", exact: true }).click();
  await until(() => page.evaluate(() => !document.querySelector(".welcome-connections")));
};

(async () => {
  // ---- the first run: getting started, dark; a wrong password; Sign up, the code, then usage data
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "welcome", "with nothing set up, getting started shows instead of the app", await shown(page));
    // As the app's theme draws it (Playwright pins a page to light otherwise).
    await page.emulateMedia({ colorScheme: null });
    const theme = await app.evaluate(({ nativeTheme }) => ({ source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }));
    await titled(page, "Welcome to Dispatch");
    // The logo's dots, light: drawn again in the dark theme's ink as the theme changes, not left in the light one's.
    const light = await until(
      () =>
        page.evaluate(() => {
          const logo = document.querySelector(".welcome-logo canvas");
          const { data } = logo.getContext("2d").getImageData(0, 0, logo.width, logo.height);
          let lit = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] > 128) lit++;
          return lit > 100 && lit;
        }),
      5000,
    );
    const look = await page.evaluate(() => {
      const column = document.querySelector(".welcome-copy").getBoundingClientRect();
      return {
        background: getComputedStyle(document.querySelector(".welcome")).backgroundColor,
        column: { width: column.width, off: Math.abs(column.left + column.width / 2 - innerWidth / 2) },
        names: [...document.querySelectorAll(".welcome label")].map((l) => l.innerText),
        placeholders: [...document.querySelectorAll(".welcome input")].map((i) => i.placeholder),
        or: document.querySelector(".welcome .divider")?.innerText,
        buttons: [...document.querySelectorAll(".welcome button")].map((b) => ({ name: b.innerText.trim(), primary: b.classList.contains("primary"), link: b.classList.contains("link") })),
      };
    });
    const said = await words(page);
    check(
      said === LOG_IN && theme.source === "dark" && theme.dark && look.background === "rgb(20, 20, 22)",
      "titled Welcome to Dispatch, with its words, in the dark theme",
      { title: await title(page), said, theme, look },
    );
    check(look.column.width === 360 && look.column.off <= 1 && light > 100, "a column 360 wide in the window's middle, under the Braille cube in light dots", { ...look, light });
    check(
      JSON.stringify(look.names) === JSON.stringify(["Email", "Password"]) &&
        JSON.stringify(look.placeholders) === JSON.stringify(["Your email address", "Your password"]) &&
        look.or === "or" &&
        JSON.stringify(look.buttons) ===
          JSON.stringify([
            { name: "Forgot password?", primary: false, link: true },
            { name: "Continue", primary: true, link: false },
            { name: "Continue with Google", primary: false, link: false },
            { name: "Sign up", primary: false, link: true },
          ]) &&
        (await footer(page)) === "Don’t have an account? Sign up",
      "logging in: the email, the password (Forgot password? at its right), Continue, or Continue with Google; Sign up under them",
      { look, footer: await footer(page) },
    );
    await shot(app, "welcome");

    check(await button(page, "Continue").isDisabled(), "Continue waits for an email and a password");
    await field(page, "Email").fill(EMAIL);
    await field(page, "Password").fill("wrong");
    await button(page, "Continue").click();
    check((await error(page)) === "Wrong email or password.", "a wrong password says so", await error(page));
    // The note's words as the note has them (its size, the danger color), not as a step's words are.
    const note = await page.evaluate(() => {
      const box = document.querySelector(".welcome .error-note");
      const probe = document.querySelector(".welcome-copy").appendChild(document.createElement("p"));
      const style = (el) => ({ size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color });
      const got = { words: style(box.querySelector(".error")), note: style(box), steps: style(probe) };
      probe.remove();
      return got;
    });
    check(
      JSON.stringify(note.words) === JSON.stringify(note.note) && note.words.size !== note.steps.size && note.words.color !== note.steps.color,
      "the note's words in the note's size and color, not a step's words'",
      note,
    );
    await shot(app, "log-in-wrong");

    await button(page, "Sign up").click();
    await titled(page, "Sign up");
    const signUp = { words: await words(page), footer: await footer(page), buttons: await buttons(page), email: await field(page, "Email").inputValue(), password: await field(page, "Password").getAttribute("placeholder"), noted: await noted(page) };
    check(
      signUp.words === null &&
        signUp.footer === "Already have an account? Log in" &&
        JSON.stringify(signUp.buttons) === JSON.stringify(["Continue", "Continue with Google", "Log in"]) &&
        signUp.email === EMAIL &&
        signUp.password === "Choose a password" &&
        signUp.noted === 0,
      "Sign up: its title alone, the email (the one given) and a password, Continue, or Continue with Google; Log in under them",
      signUp,
    );
    await shot(app, "sign-up");
    await field(page, "Password").fill("a-good-password");
    await button(page, "Continue").click();
    await titled(page, "Check your email");
    check(
      (await words(page)) === `A code’s on its way to ${EMAIL}.` && (await footer(page)) === "Didn’t get it? Send it again Back",
      "a new account: its code's on its way, to the email given; Send it again, Back",
      { words: await words(page), footer: await footer(page) },
    );
    await button(page, "Back").click();
    check(!!(await titled(page, "Sign up")), "the code's Back: back to Sign up", await title(page));
    await button(page, "Continue").click();
    await titled(page, "Check your email");
    await shot(app, "code");
    await field(page, "Code").fill("000000");
    await button(page, "Continue").click();
    check((await error(page)) === "That code is wrong or has expired.", "a wrong code says so", await error(page));
    await field(page, "Code").fill("123456");
    await button(page, "Continue").click();
    // GitHub's signed in (the stand-in CLI): its step's skipped, to usage data.
    await pastConnections(page, "Usage data");
    check(!!(await titled(page, "Usage data")), "the code right, GitHub signed in already: usage data", await title(page));
    await shot(app, "usage");
    await button(page, "Not now").click();
    const opened = await until(async () => (await shown(page)) === "app");
    check(opened === true, "Not now: the app opens", await shown(page));
    const after = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    check(saved(FRESH).privacy === true && saved(FRESH).asked === true && after === "system", "Privacy mode's on, asked's kept, and the theme's back to the app's own", { saved: saved(FRESH), after });
    const account = await until(() => {
      const f = fake(FRESH);
      return f.user?.email === EMAIL && f.profile.analytics_enabled === false && f.devices.length === 1 && f;
    });
    check(!!account && account.devices[0].install === saved(FRESH).id && account.devices[0].platform === process.platform, "the account keeps the choice (not sharing) and this computer, by the install's ID", fake(FRESH));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- opened again: straight in; Settings › Account signs out, back to it; that email again, log in; Google, at once
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "app", "opened again, it goes straight to the app", await shown(page));
    await page.locator(".sidebar-bottom .row-main").click();
    const row = page.locator('.page.settings [data-section="account"] .setting');
    await row.waitFor();
    check((await row.locator(".setting-value").innerText()) === EMAIL, "Settings › Account: the account's email", await row.innerText());
    await shot(app, "settings-account");
    await row.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();
    check(!!(await titled(page, "Welcome to Dispatch")), "signed out: back to logging in", await title(page));
    check(fake(FRESH).user === null, "signed out of the account", fake(FRESH).user);
    await button(page, "Sign up").click();
    await field(page, "Email").fill(EMAIL);
    await field(page, "Password").fill("a-good-password");
    await button(page, "Continue").click();
    check((await error(page)) === "There’s already an account with that email. Log in instead.", "signing up with an account's email: log in instead", await error(page));
    await button(page, "Log in").click();
    check(!!(await titled(page, "Welcome to Dispatch")) && (await noted(page)) === 0, "Log in: back to logging in, the note gone", { title: await title(page), noted: await noted(page) });
    await button(page, "Continue with Google").click();
    check((await until(async () => (await shown(page)) === "app")) === true && fake(FRESH).user?.email === "google-user@example.com", "Google: signed in, and (usage data answered) the app", { shown: await shown(page), user: fake(FRESH).user });
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- Google, in the browser: Cancel goes back to where it came from, with nothing to say; failing, back, saying so
  {
    const { app, page, logs } = await launch(GOOGLE, { google: "wait" });
    await titled(page, "Welcome to Dispatch");
    await button(page, "Continue with Google").click();
    await until(() => waiting(page));
    const asked = { title: await title(page), words: await words(page), line: await page.locator(".welcome .welcome-waiting").innerText(), buttons: await buttons(page) };
    check(
      asked.title === "Welcome to Dispatch" && asked.words === "Sign in with Google in your browser, and you’ll be back here." && asked.line === "Waiting for Google" && JSON.stringify(asked.buttons) === JSON.stringify(["Cancel"]),
      "Continue with Google: waiting for it in the browser, with Cancel alone",
      asked,
    );
    await shot(app, "google");
    await button(page, "Cancel").click();
    await until(async () => (await words(page)) === LOG_IN);
    check((await words(page)) === LOG_IN, "Cancel: back to logging in", { title: await title(page), words: await words(page) });
    await sleep(500);
    check((await noted(page)) === 0 && (await waiting(page)) === 0, "with nothing to say, and not waiting", { note: await noted(page) });
    await button(page, "Sign up").click();
    await titled(page, "Sign up");
    await button(page, "Continue with Google").click();
    await until(() => waiting(page));
    await button(page, "Cancel").click();
    check(!!(await titled(page, "Sign up")) && (await noted(page)) === 0, "from Sign up, Cancel goes back to Sign up", await title(page));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }
  {
    const { app, page, logs } = await launch(GOOGLE, { google: "fail" });
    await titled(page, "Welcome to Dispatch");
    await button(page, "Continue with Google").click();
    const failed = await error(page);
    check(
      failed === "Google didn’t sign you in." && (await words(page)) === LOG_IN && (await waiting(page)) === 0 && (await button(page, "Continue with Google").isEnabled()),
      "Google failing: back to logging in, saying so, Continue with Google there to try again",
      { failed, title: await title(page) },
    );
    await shot(app, "google-failed");
    // The stand-in account's never written: no one's signed in.
    const nobody = !fs.existsSync(path.join(GOOGLE, "fake-account.json")) || fake(GOOGLE).user === null;
    check(nobody, "and not signed in", nobody || fake(GOOGLE).user);
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- a forgotten password, chosen anew with a code; then GitHub signed out: its step, after signing in
  {
    const { app, page, logs } = await launch(SIGNED_OUT, { bin: NO_GITHUB });
    await titled(page, "Welcome to Dispatch");
    await button(page, "Forgot password?").click();
    await titled(page, "Forgot your password?");
    await button(page, "Back").click();
    check(!!(await titled(page, "Welcome to Dispatch")), "a forgotten password's Back: back to logging in", await title(page));
    await button(page, "Forgot password?").click();
    await field(page, "Email").fill(EMAIL);
    await button(page, "Send code").click();
    await titled(page, "Check your email");
    await button(page, "Back").click();
    check(!!(await titled(page, "Forgot your password?")), "its code's Back: back to the forgotten password", await title(page));
    await button(page, "Send code").click();
    await titled(page, "Check your email");
    await field(page, "Code").fill("123456");
    await button(page, "Continue").click();
    check(!!(await titled(page, "Choose a new password")), "a forgotten password: a code emailed, then a new password", await title(page));
    await field(page, "New password").fill("another-good-one");
    await button(page, "Continue").click();
    check(!!(await titled(page, "Your GitHub")), "signed in, with GitHub signed out: its step", await title(page));
    const github = await buttons(page);
    check(JSON.stringify(github) === JSON.stringify(["Sign in with GitHub"]), "Sign in with GitHub", github);
    await shot(app, "github");
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- someone who used the app before: straight in
  {
    const { app, page, logs } = await launch(USED);
    check((await shown(page)) === "app", "with projects on file from before, it goes straight to the app", await shown(page));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
