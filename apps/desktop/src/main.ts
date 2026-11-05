import { app, BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// `electron . --smoke-test` loads the window without showing it, checks that the
// preload bridge is there, saves a screenshot and quits. Exit code 1 on failure.
const smokeTest = process.argv.includes("--smoke-test");

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 960,
    height: 640,
    minWidth: 640,
    minHeight: 420,
    title: "Efficient Worktrees",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  if (smokeTest) {
    win.webContents.once("did-finish-load", () => void runSmokeTest(win));
  } else {
    win.once("ready-to-show", () => win.show());
  }
  return win;
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    const bridge = await win.webContents.executeJavaScript("typeof window.desktop?.versions?.electron");
    if (bridge !== "string") throw new Error("preload bridge (window.desktop) is missing");
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) throw new Error("captured an empty page");
    const out = path.join(tmpdir(), "efficient-worktrees-smoke.png");
    writeFileSync(out, image.toPNG());
    console.log(`smoke test passed; screenshot: ${out}`);
    app.exit(0);
  } catch (err) {
    console.error(`smoke test failed: ${err instanceof Error ? err.message : err}`);
    app.exit(1);
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
