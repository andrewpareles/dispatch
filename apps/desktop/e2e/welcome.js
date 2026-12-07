// The first run, in the built app, hidden, with a mock model (--mock-ai): with nothing set up, the Welcome screen instead of
// the app, in the dark theme whatever the one chosen: its title, the cube in dots, an email field and Continue, which waits
// for an email; given one, it's kept (setup.json) and the app opens, in its own theme again; opened again, straight in. And
// someone who used the app before it asked (projects on file) goes straight in, asked nothing.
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
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, signed in, so past the Welcome comes the app
const FRESH = path.join(WORK, "fresh");
const USED = path.join(WORK, "used");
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

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [FRESH, USED, OUT, BIN]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
// Someone who used the app before it asked: a project on file, no email.
fs.writeFileSync(path.join(USED, "projects.json"), JSON.stringify([{ id: "p-blog", name: "blog" }]));

const launch = async (data) => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: data } });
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

(async () => {
  // ---- the first run: the Welcome screen, dark
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "welcome", "with nothing set up, the Welcome screen shows instead of the app", await shown(page));
    // As the app's theme draws it (Playwright pins a page to light otherwise).
    await page.emulateMedia({ colorScheme: null });
    const theme = await app.evaluate(({ nativeTheme, BrowserWindow }) => ({ source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, background: BrowserWindow.getAllWindows()[0].getBackgroundColor() }));
    const look = await page.evaluate(() => {
      const welcome = document.querySelector(".welcome");
      const art = document.querySelector(".welcome-art");
      // Dots drawn: how many of the art's pixels aren't clear.
      const ctx = art.getContext("2d");
      const { data } = ctx.getImageData(0, 0, art.width, art.height);
      let inked = 0;
      for (let i = 3; i < data.length; i += 4 * 7) if (data[i] > 0) inked++;
      // How far right the dots reach on the row through the middle, and whether any sit under the words.
      const words = document.querySelector(".welcome-copy").getBoundingClientRect();
      const dpr = art.width / welcome.clientWidth;
      const row = Math.round((art.height / 2));
      let underWords = 0;
      for (let x = 0; x < Math.round(words.right * dpr * 0.8); x++) if (data[(row * art.width + x) * 4 + 3] > 0) underWords++;
      return {
        title: document.querySelector(".welcome h1").innerText.replace(/\s+/g, " "),
        background: getComputedStyle(welcome).backgroundColor,
        dark: matchMedia("(prefers-color-scheme: dark)").matches,
        inked,
        underWords,
        field: { placeholder: document.querySelector(".welcome input").placeholder, focused: document.activeElement === document.querySelector(".welcome input") },
        art: { w: art.width, h: art.height },
      };
    });
    check(
      look.title === "Welcome to Dispatch" && look.dark && look.background === "rgb(25, 24, 23)" && theme.source === "dark" && theme.dark,
      "titled Welcome to Dispatch, in the dark theme (the app asks for it while the screen shows)",
      { look, theme },
    );
    check(look.inked > 2000 && look.underWords === 0, "the cube in dots behind, fading out before the words", { inked: look.inked, underWords: look.underWords, art: look.art });
    check(look.field.placeholder === "Email" && look.field.focused, "an email field, typed in at once", look.field);
    const button = page.locator(".welcome button", { hasText: "Continue" });
    check(await button.isDisabled(), "Continue waits for an email");
    await page.keyboard.type("someone");
    check(await button.isDisabled(), "and something that isn't one doesn't do");
    await page.keyboard.press("Enter");
    await sleep(300);
    check((await shown(page)) === "welcome" && !fs.existsSync(path.join(FRESH, "setup.json")), "nor does Enter go on with it");
    await page.keyboard.type("@example.com");
    check(!(await button.isDisabled()), "an email does");
    await shot(app, "welcome");
    await page.keyboard.press("Enter");
    const opened = await until(async () => (await shown(page)) === "app");
    check(opened === true, "Enter keeps it and opens the app", await shown(page));
    const kept = JSON.parse(fs.readFileSync(path.join(FRESH, "setup.json"), "utf8"));
    const after = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    check(kept.email === "someone@example.com" && typeof kept.at === "number" && after === "system", "the email's kept with the app's settings (setup.json), and the theme's back to the app's own", { kept, after });
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- opened again: straight in
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "app", "opened again, it goes straight to the app", await shown(page));
    check((await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)) === "system", "in its own theme");
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- someone who used the app before it asked: straight in, asked nothing
  {
    const { app, page, logs } = await launch(USED);
    check((await shown(page)) === "app", "with projects on file from before, it goes straight to the app", await shown(page));
    check(!fs.existsSync(path.join(USED, "setup.json")), "and asks for nothing");
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
