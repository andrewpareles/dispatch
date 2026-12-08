// Getting started, in the built app, hidden, with a mock model (--mock-ai), whose account is a stand-in for Supabase
// (account.ts: fake-account.json; its Google signs in at once, or as DISPATCH_FAKE_GOOGLE says). With nothing set up, it
// shows instead of the app, in the dark theme whatever the one chosen: its first screen, "Welcome to Dispatch", its words,
// the cube in dots (none of it near the words), then Continue with Google alone. Google signs in; then, GitHub signed in
// already, usage data, in a column 360 wide in the window's middle under the Braille cube (in the dark theme's ink): Not now
// turns on Privacy mode, and the app opens, in its own theme again, the account keeping the choice and this computer.
// Opened again, straight in. Settings › Account signs out, back to the first screen; Google signs in at once. Google,
// waiting in the browser: Waiting for Google and Cancel, which goes back as it was, quietly; Google failing says so, in the
// error note's own words. Signed out of GitHub, its step comes after signing in. And someone who used the app before
// (projects on file) goes straight in. Step 3, AI connections, where the app has it, is gone past with nothing brought over.
// Usage: node e2e/welcome.js [shots-prefix]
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
const GOOGLE_USER = "google-user@example.com";
const WELCOME = "Welcome to Dispatch";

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
// The first screen: its title, over the cube in dots.
const landed = (page) => until(() => page.evaluate((welcome) => !!document.querySelector(".welcome.landing .welcome-art") && document.querySelector(".welcome h1")?.innerText.replace(/\s+/g, " ") === welcome, WELCOME));
// A step's words: the column's own paragraph, under its title.
const words = (page) => page.evaluate(() => document.querySelector(".welcome-copy > p:not([class])")?.innerText ?? null);
const buttons = (page) => page.evaluate(() => [...document.querySelectorAll(".welcome button")].map((b) => ({ name: b.innerText.trim(), primary: b.classList.contains("primary"), disabled: b.disabled })));
const error = (page) => until(() => page.evaluate(() => document.querySelector(".welcome .error-note")?.innerText ?? null), 5000);
const noted = (page) => page.locator(".welcome .error-note").count();
const fake = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "fake-account.json"), "utf8"));
const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "analytics.json"), "utf8"));
const button = (page, name) => page.locator(".welcome").getByRole("button", { name, exact: true });
const GOOGLE_ONLY = JSON.stringify([{ name: "Continue with Google", primary: true, disabled: false }]);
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
  // ---- the first run: getting started, dark; Google, then usage data
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "welcome", "with nothing set up, getting started shows instead of the app", await shown(page));
    // As the app's theme draws it (Playwright pins a page to light otherwise).
    await page.emulateMedia({ colorScheme: null });
    const theme = await app.evaluate(({ nativeTheme }) => ({ source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }));
    await landed(page);
    const look = await page.evaluate(() => {
      const art = document.querySelector(".welcome-art");
      const { data } = art.getContext("2d").getImageData(0, 0, art.width, art.height);
      // 40 past the words' right edge, in the canvas's pixels
      const clear = (document.querySelector(".welcome-copy").getBoundingClientRect().right + 40) * (art.width / art.clientWidth);
      let inked = 0;
      let near = 0;
      for (let i = 3; i < data.length; i += 4 * 7) {
        if (data[i] === 0) continue;
        inked++;
        if (((i - 3) / 4) % art.width < clear) near++;
      }
      return { background: getComputedStyle(document.querySelector(".welcome")).backgroundColor, inked, near, fields: document.querySelectorAll(".welcome input").length };
    });
    const said = await words(page);
    check(
      said === "Log in to start working with specs, swarms, and dispatch agents" && theme.source === "dark" && theme.dark && look.background === "rgb(20, 20, 22)" && look.inked > 2000,
      "titled Welcome to Dispatch, with its words, over the cube in dots, in the dark theme",
      { title: await title(page), said, theme, look },
    );
    check(look.near === 0, "none of the dots under the words, nor within 40 of them", look.near);
    const first = await buttons(page);
    check(look.fields === 0 && JSON.stringify(first) === GOOGLE_ONLY, "then Continue with Google (primary) alone, and no fields", { first, fields: look.fields });
    await shot(app, "welcome");

    await button(page, "Continue with Google").click();
    // GitHub's signed in (the stand-in CLI): its step's skipped, to usage data.
    await pastConnections(page, "Usage data");
    check(!!(await titled(page, "Usage data")), "Google signed in, GitHub already: usage data", await title(page));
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
    const column = await page.evaluate(() => {
      const box = document.querySelector(".welcome-copy").getBoundingClientRect();
      return { art: !!document.querySelector(".welcome-art"), width: box.width, off: Math.abs(box.left + box.width / 2 - innerWidth / 2) };
    });
    check(!column.art && column.width === 360 && column.off <= 1 && light > 100, "in a column 360 wide in the window's middle, under the Braille cube in light dots, the cube in dots gone", { ...column, light });
    await shot(app, "usage");
    await button(page, "Not now").click();
    const opened = await until(async () => (await shown(page)) === "app");
    check(opened === true, "Not now: the app opens", await shown(page));
    const after = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    check(saved(FRESH).privacy === true && saved(FRESH).asked === true && after === "system", "Privacy mode's on, asked's kept, and the theme's back to the app's own", { saved: saved(FRESH), after });
    const account = await until(() => {
      const f = fake(FRESH);
      return f.user?.email === GOOGLE_USER && f.profile.analytics_enabled === false && f.devices.length === 1 && f;
    });
    check(!!account && account.devices[0].install === saved(FRESH).id && account.devices[0].platform === process.platform, "the account (Google's) keeps the choice (not sharing) and this computer, by the install's ID", fake(FRESH));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- opened again: straight in; Settings › Account signs out, back to the first screen; Google, at once
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "app", "opened again, it goes straight to the app", await shown(page));
    await page.locator(".sidebar-bottom .row-main").click();
    const row = page.locator('.page.settings [data-section="account"] .setting');
    await row.waitFor();
    check((await row.locator(".setting-value").innerText()) === GOOGLE_USER, "Settings › Account: the account's email", await row.innerText());
    await shot(app, "settings-account");
    await row.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();
    check(!!(await landed(page)) && JSON.stringify(await buttons(page)) === GOOGLE_ONLY, "signed out: back to the first screen, Continue with Google", await buttons(page));
    check(fake(FRESH).user === null, "signed out of the account", fake(FRESH).user);
    await button(page, "Continue with Google").click();
    check((await until(async () => (await shown(page)) === "app")) === true && fake(FRESH).user?.email === GOOGLE_USER, "Google: signed in, and (usage data answered) the app", { shown: await shown(page), user: fake(FRESH).user });
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- Google, in the browser: Waiting for Google and Cancel, which goes back as it was; failing, saying so
  {
    const { app, page, logs } = await launch(GOOGLE, { google: "wait" });
    await landed(page);
    await button(page, "Continue with Google").click();
    const asked = await until(async () => {
      const now = await buttons(page);
      return now.some((b) => b.name === "Waiting for Google") && now;
    });
    check(
      JSON.stringify(asked) === JSON.stringify([{ name: "Waiting for Google", primary: true, disabled: true }, { name: "Cancel", primary: false, disabled: false }]) && (await title(page)) === WELCOME,
      "Continue with Google: Waiting for Google, and Cancel, on the first screen",
      asked,
    );
    await shot(app, "google");
    await button(page, "Cancel").click();
    await sleep(500);
    check(JSON.stringify(await buttons(page)) === GOOGLE_ONLY && (await noted(page)) === 0, "Cancel: Continue with Google again, with nothing to say", { buttons: await buttons(page), noted: await noted(page) });
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }
  {
    const { app, page, logs } = await launch(GOOGLE, { google: "fail" });
    await landed(page);
    await button(page, "Continue with Google").click();
    const failed = await error(page);
    check(failed === "Google didn’t sign you in." && JSON.stringify(await buttons(page)) === GOOGLE_ONLY, "Google failing says so, Continue with Google there to try again", { failed, buttons: await buttons(page) });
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
    await shot(app, "google-failed");
    // The stand-in account's never written: no one's signed in.
    const nobody = !fs.existsSync(path.join(GOOGLE, "fake-account.json")) || fake(GOOGLE).user === null;
    check(nobody, "and not signed in", nobody || fake(GOOGLE).user);
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- GitHub signed out: its step, after signing in
  {
    const { app, page, logs } = await launch(SIGNED_OUT, { bin: NO_GITHUB });
    await landed(page);
    await button(page, "Continue with Google").click();
    check(!!(await titled(page, "Your GitHub")), "signed in, with GitHub signed out: its step", await title(page));
    const github = (await buttons(page)).map((b) => b.name);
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
