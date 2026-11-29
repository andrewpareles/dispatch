// The Void spinner on a row while a reply's going (--mock-ai) never shows a frame out of step, at its
// loop's restart or anywhere: every frame the window presents, each spinner's ink in its thirds.
// Whether a frame catches a restart out of step depends on where in a frame it falls, which is set
// by when the spinner started: so its start is moved 2ms on at each rest, 36ms in all.
// Usage: node e2e/spinner.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "efficient-worktrees-e2e");
const WORK = path.join(TMP, "spinner");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const STARTS = 18;
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const at = Date.now() - 60_000;
const CHAT = randomUUID();
fs.writeFileSync(path.join(DATA, "threads", `${CHAT}.json`), JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Spins", createdAt: at, updatedAt: at, readAt: at, messages: [] }));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, EFFICIENT_WORKTREES_DATA_DIR: DATA },
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 700));
  const page = await app.firstWindow();
  await page.waitForSelector(".sidebar");
  await page.locator(".row.depth-1 .row-main", { has: page.locator('.label:text-is("work")') }).click();
  await page.fill(".thread-composer textarea", `/tool bash {"command":"sleep 60"}`);
  await page.press(".thread-composer textarea", "Enter");
  await page.waitForSelector(".void-spinner", { timeout: 10000 });
  await page.waitForTimeout(500);
  const spinners = await page.evaluate(() => [...document.querySelectorAll(".void-spinner")].map((el) => el.getBoundingClientRect().toJSON()));
  check(spinners.length === 2, "a reply going: the cube turns on its worktree's row and its project's", spinners.length);

  // Each presented frame's ink in each spinner's thirds, clockwise from the top: where its top, right
  // and left faces rest. The corner of a spinner's box is its row's background.
  await app.evaluate(({ BrowserWindow }, spinners) => {
    const win = BrowserWindow.getAllWindows()[0];
    const width = win.getContentSize()[0];
    globalThis.spinnerFrames = [];
    win.webContents.beginFrameSubscription(false, (image) => {
      const bitmap = image.toBitmap();
      const across = image.getSize().width;
      const scale = across / width;
      const shade = (x, y) => (bitmap[(y * across + x) * 4] + bitmap[(y * across + x) * 4 + 1] + bitmap[(y * across + x) * 4 + 2]) / 765;
      globalThis.spinnerFrames.push(
        spinners.map((r) => {
          const cx = (r.x + r.width / 2) * scale, cy = (r.y + r.height / 2) * scale, radius = (r.width / 2) * scale;
          const background = shade(Math.floor(cx - radius), Math.floor(cy - radius));
          const ink = [0, 0, 0];
          for (let y = Math.floor(cy - radius); y < cy + radius; y++)
            for (let x = Math.floor(cx - radius); x < cx + radius; x++) {
              const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
              if (dx * dx + dy * dy > radius * radius) continue;
              const third = Math.floor((((Math.atan2(dx, -dy) * 180) / Math.PI + 420) % 360) / 120);
              ink[third] += Math.abs(shade(x, y) - background);
            }
          return ink;
        }),
      );
    });
  }, spinners);
  // A turn every 1.2s, resting for its first 0.36s: in each rest's middle, every spinner animation
  // moves 2ms on. By timer: asking for every frame (requestAnimationFrame) changes when frames come, and hid the flash.
  await page.evaluate(
    (starts) =>
      new Promise((done) => {
        const animations = document.getAnimations().filter((a) => a.animationName?.startsWith("void-spinner"));
        let moved = 0;
        const next = () =>
          setTimeout(() => {
            if (moved === starts) return done();
            for (const a of animations) a.startTime -= 2;
            moved++;
            next();
          }, (1370 - (animations[0].currentTime % 1200)) % 1200);
        next();
      }),
    STARTS,
  );
  const frames = await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription();
    return globalThis.spinnerFrames;
  });
  check(frames.length > STARTS * 15, "frames came all along", frames.length);

  const apart = (p, q) => p.reduce((sum, v, i) => sum + Math.abs(v - q[i]), 0);
  spinners.forEach((_, s) => {
    const inks = frames.map((f) => f[s]);
    const total = Math.max(...inks.map((ink) => ink[0] + ink[1] + ink[2]));
    // At rest: the fifth still frame in a row. Turning: a frame that moved.
    const still = inks.map((ink, i) => i > 0 && apart(ink, inks[i - 1]) < total * 0.005);
    const rests = inks.filter((_, i) => i >= 4 && still.slice(i - 3, i + 1).every(Boolean));
    const turns = inks.filter((ink, i) => i > 0 && apart(ink, inks[i - 1]) > total * 0.01);
    const shaded = rests.every(([top, right, left]) => Math.abs(right / top - 0.7) < 0.05 && Math.abs(left / top - 0.45) < 0.05);
    check(rests.length > STARTS && turns.length > STARTS && shaded, `spinner ${s + 1}: it rests and turns, and at rest it's shaded like the logo: the top solid, the right 0.7, the left 0.45`, {
      rests: rests.length, turns: turns.length, off: rests.find(([top, right, left]) => Math.abs(right / top - 0.7) >= 0.05 || Math.abs(left / top - 0.45) >= 0.05),
    });
    // Out of step: a frame far from the frames before and after it, while they're near each other.
    const out = inks.flatMap((ink, i) => (i > 0 && i < inks.length - 1 && apart(ink, inks[i - 1]) + apart(ink, inks[i + 1]) - apart(inks[i - 1], inks[i + 1]) > total * 0.2 ? [{ frame: i, ink }] : []));
    check(out.length === 0, `spinner ${s + 1}: no frame out of step, from ${STARTS + 1} starts 2ms apart (${inks.length} frames)`, out.slice(0, 5));
  });

  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
