// A tour of the app, to look a design change over (docs/design.md): seeds a repository with worktrees, chats, tests and
// changes, then opens each screen of the built app (hidden, --mock-ai, scratch data) and captures it, light and dark; then
// the first run's Welcome screen, with nothing set up, once (it's always dark), and the Log in and Sign up forms it opens.
// Usage: node scripts/tour.js <out-dir> [screen ...]   (all of them without names)
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const APP = path.join(__dirname, "..");
const { _electron: electron } = require("playwright-core");
const ELECTRON = require("electron");
const OUT = path.resolve(process.argv[2] ?? "tour-out");
const ONLY = process.argv.slice(3);
const WORK = path.join(fs.realpathSync(require("node:os").tmpdir()), "dispatch-tour");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop");
const WT = path.join(WORK, "worktrees", "shop-checkout");
const WT2 = path.join(WORK, "worktrees", "shop-totals");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
const write = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
write(MAIN, "README.md", "# Shop\n\nA small storefront.\n");
write(MAIN, "package.json", JSON.stringify({ name: "shop", scripts: { test: "node --test" } }, null, 2) + "\n");
write(MAIN, "src/cart.ts", "export function total(items: { price: number }[]) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n");
write(MAIN, "src/checkout.ts", "export function checkout() {\n  return 'todo';\n}\n");
write(MAIN, "test/cart.test.js", "// totals\n");
write(MAIN, ".github/workflows/ci.yml", "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
git(MAIN, "worktree", "add", "-q", "-b", "checkout-flow", WT);
git(MAIN, "worktree", "add", "-q", "-b", "fix-totals", WT2);
write(WT, "src/checkout.ts", "export function checkout(cart: string[]) {\n  if (cart.length === 0) throw new Error('empty');\n  return { ok: true, items: cart.length };\n}\n");
git(WT, "commit", "-qam", "Checkout returns a receipt");
write(WT, "src/cart.ts", "export function total(items: { price: number; qty?: number }[]) {\n  return items.reduce((sum, item) => sum + item.price * (item.qty ?? 1), 0);\n}\n");
write(WT, "src/receipt.ts", "export const receipt = (n: number) => `${n} items`;\n");
write(WT, ".void/tests.json", JSON.stringify({
  unit: { description: "Cart and checkout logic", suites: { cart: { description: "Totals and quantities", files: ["test/cart.test.js"] }, checkout: { description: "Empty carts and receipts", files: ["test/checkout.test.js"] } } },
  e2e: { description: "The storefront in a browser", files: ["e2e/store.spec.ts"] },
  lint: { description: "Types and style", files: ["tsconfig.json"] },
}));
write(WT, ".void/test-state.json", JSON.stringify({ "unit/cart": { state: "passed" }, "unit/checkout": { state: "failed", message: "Expected checkout([]) to throw 'empty'\n  at test/checkout.test.js:4:3" }, lint: { state: "passed" } }));

fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }, { id: "p-blog", name: "blog" }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
const at = Date.now() - 3600_000;
const thread = (id, worktreePath, worktreeLabel, title, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-shop", worktreePath, worktreeLabel, title, createdAt: at, updatedAt: at, readAt: at, messages: [], ...extra }),
  );
const CHAT = randomUUID();
const SPEC = randomUUID();
thread(CHAT, WT, "checkout-flow", "Add the checkout flow");
thread(SPEC, WT2, "fix-totals", "Fix totals", { mode: "spec" });
thread(randomUUID(), WT2, "fix-totals", "Round to cents", { createdAt: at + 5 });

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, DISPATCH_DATA_DIR: DATA }, timeout: 30000 });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  await page.waitForSelector(".sidebar");
  // The page as each scheme draws it (Playwright pins it to light otherwise), and the window's own color behind it.
  const theme = async (mode) => {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
  };
  const shot = async (name) => {
    if (ONLY.length && !ONLY.includes(name)) return;
    for (const mode of ["light", "dark"]) {
      await theme(mode);
      await sleep(350);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
    await theme("light");
    console.log("shot", name);
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  const until = async (test, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await test()) return true;
      await sleep(100);
    }
    return false;
  };
  const send = async (id, text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(() => replying(id), 4000);
    await until(async () => !(await replying(id)), 30000);
    await sleep(400);
  };
  const row = (label) => page.locator(".row.depth-1 .row-main", { has: page.locator(`.label:text-is("${label}")`) });

  await sleep(800);
  await shot("new-chat");

  await row("checkout-flow").click();
  await page.locator(".thread-composer textarea").waitFor();
  await send(CHAT, '/tool read_file {"path":"src/cart.ts"}\n/tool bash {"command":"git status --short"}');
  await send(CHAT, "Add a checkout page that shows the cart's total, and a receipt after paying.");
  await shot("chat");

  await page.getByRole("tab", { name: "Tests" }).click();
  await sleep(500);
  await shot("tests");

  await page.getByRole("tab", { name: "Chat" }).first().click().catch(() => {});
  if ((await page.locator('.panel-toggles button[aria-label="Side panel"][aria-pressed="true"]').count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-new-option").first().waitFor();
  await shot("side-new");
  const open = async (kind) => {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await page.locator(".side-new-option", { hasText: kind }).click();
    await sleep(900);
  };
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  await sleep(1200);
  await shot("side-changes");
  await open("Files");
  await shot("side-files");
  // A file's menu, its Open in open beside it.
  await page.locator('.file-node[data-path="src"]').click();
  await page.locator('.file-node[data-path="src/cart.ts"]').click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: /^Open in$/ }).hover();
  await page.locator(".menu .menu-item", { hasText: "System default" }).waitFor();
  await shot("file-menu");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await open("Terminal");
  await sleep(800);
  await shot("side-terminal");
  await open("PR");
  await shot("side-pr");
  await open("CI");
  await shot("side-ci");
  await page.click('.panel-toggles button[aria-label="Side panel"]');

  await row("fix-totals").click();
  await page.locator(".thread-composer textarea").waitFor();
  await send(SPEC, "Totals should round to cents, half up.");
  await send(SPEC, '/tool ask_user_options {"question":"Which rounding?","options":["Half up","Banker\'s"]}');
  await shot("spec");
  // A worktree with no tests looked for yet: the Tests tab empty.
  await page.getByRole("tab", { name: "Tests" }).click();
  await page.locator(".tests-view .tests-refresh").waitFor();
  await shot("tests-empty");
  await page.getByRole("tab", { name: "Spec" }).click();

  await page.locator(".row.depth-1", { has: page.locator('.label:text-is("checkout-flow")') }).click({ button: "right" });
  await page.getByRole("menu").waitFor();
  await shot("menu");
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.getByRole("alertdialog").waitFor();
  await shot("dialog");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

  await page.locator(".sidebar-bottom .row-main").click();
  await page.locator(".page.settings").waitFor();
  await sleep(400);
  await shot("settings");
  await page.locator(".settings-nav").getByRole("button", { name: "Configurations", exact: true }).click();
  await sleep(500);
  await shot("settings-config");

  // A newer version, downloaded: its small round button beside Settings.
  await page.keyboard.press("Escape");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: true }));
  await page.locator(".update-button").waitFor();
  await shot("update");

  // Signed out of GitHub: the page to sign in on, in place of the app; then, signing in, the code to enter there.
  fs.writeFileSync(
    path.join(BIN, "gh"),
    `#!/bin/sh\ncase "$1 $2" in\n  "auth token") exit 1 ;;\n  "auth login") echo "! First copy your one-time code: WDJB-MJHT" >&2; echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2; sleep 60 ;;\nesac\necho '[]'\n`,
    { mode: 0o755 },
  );
  await page.reload();
  await page.locator(".sign-in").waitFor();
  await shot("sign-in");
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await page.locator(".sign-in-code").waitFor();
  await shot("sign-in-code");
  await page.getByRole("button", { name: "Cancel" }).click();

  if (errors.length) console.log(errors.join("\n"));
  await app.close();

  // The first run, with nothing set up: the Welcome screen. It's dark whatever the theme (the app asks for the dark one while
  // it shows), so it's captured once, as the app's theme draws it (Playwright pins a page to light otherwise).
  if (!ONLY.length || ONLY.includes("welcome")) {
    const fresh = path.join(WORK, "fresh");
    fs.mkdirSync(fresh, { recursive: true });
    const first = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, DISPATCH_DATA_DIR: fresh }, timeout: 30000 });
    const welcome = await first.firstWindow();
    await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
    await welcome.waitForSelector(".welcome");
    await welcome.emulateMedia({ colorScheme: null });
    const capture = async (name) => {
      const png = await first.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(png, "base64"));
      console.log(`shot ${name}`);
    };
    await sleep(800);
    await capture("welcome");
    // Then the form each of its buttons opens, and Back.
    for (const [open, name] of [["Log in", "welcome-log-in"], ["Sign up", "welcome-sign-up"]]) {
      await welcome.locator(".welcome").getByRole("button", { name: open, exact: true }).click();
      await welcome.locator('.welcome input[placeholder="Email"]').waitFor();
      await sleep(300);
      await capture(name);
      await welcome.locator(".welcome").getByRole("button", { name: "Back", exact: true }).click();
    }
    await first.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
