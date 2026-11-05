import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, type MessageBoxOptions } from "electron";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AppState, CreateThreadInput, Project, Thread, ThreadMenuAction, Worktree } from "../shared/types";
import { registerAiIpc } from "./ai";
import { createWorktree, listWorktrees, mainWorktreePath } from "./git";
import { Store } from "./store";
import { suggestProjects } from "./suggestions";

// `--smoke-test` loads the window without showing it, checks that the UI rendered,
// saves a screenshot and quits (exit code 1 on failure). `--hidden` only keeps the
// window hidden, for driving the app from automated checks.
const smokeTest = process.argv.includes("--smoke-test");
const hidden = smokeTest || process.argv.includes("--hidden");

let store: Store;

/** The platform's app-data directory, e.g. ~/Library/Application Support/efficient-worktrees on macOS. */
async function dataDir(): Promise<string> {
  if (process.env.EFFICIENT_WORKTREES_DATA_DIR) return process.env.EFFICIENT_WORKTREES_DATA_DIR;
  const { default: envPaths } = await import("env-paths");
  return envPaths("efficient-worktrees", { suffix: "" }).data;
}

async function loadState(): Promise<AppState> {
  const [stored, threads] = await Promise.all([store.projects(), store.threads()]);
  threads.sort((a, b) => b.updatedAt - a.updatedAt);
  const lastActive = (w: Worktree) => threads.find((t) => t.worktreePath === w.path)?.updatedAt ?? 0;

  const projects = await Promise.all(
    stored.map(async (project): Promise<Project> => {
      const worktrees = await listWorktrees(project.path).catch(() => [] as Worktree[]);
      // A thread stays visible even if git no longer knows its worktree.
      for (const t of threads) {
        if (t.projectId === project.id && !worktrees.some((w) => w.path === t.worktreePath)) {
          worktrees.push({ path: t.worktreePath, label: t.worktreeLabel, isMain: false });
        }
      }
      worktrees.sort(
        (a, b) => Number(b.isMain) - Number(a.isMain) || lastActive(b) - lastActive(a) || a.label.localeCompare(b.label),
      );
      return { ...project, worktrees };
    }),
  );
  return { projects, threads };
}

/** e.g. "Fix the login bug" -> "fix-the-login-bug-3f9a". */
function branchName(text: string): string {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5);
  const slug = words.join("-").slice(0, 40).replace(/-+$/, "");
  return `${slug || "worktree"}-${randomBytes(2).toString("hex")}`;
}

function cleanText(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new Error("Message is empty.");
  return text;
}

async function requireThread(id: unknown): Promise<Thread> {
  const thread = await store.thread(String(id));
  if (!thread) throw new Error("Chat not found.");
  return thread;
}

function registerIpc(): void {
  registerAiIpc(store);

  ipcMain.handle("state:get", () => loadState());

  ipcMain.handle("project:suggest", async () => suggestProjects((await store.projects()).map((p) => p.path)));

  ipcMain.handle("project:add", async (event, dir?: unknown) => {
    let folder = typeof dir === "string" ? dir : null;
    if (!folder) {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = { properties: ["openDirectory" as const] };
      const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || picked.filePaths.length === 0) return { state: await loadState(), projectId: null };
      folder = picked.filePaths[0];
    }

    const root = await mainWorktreePath(folder);
    const projects = await store.projects();
    let project = projects.find((p) => p.path === root);
    if (!project) {
      project = { id: randomUUID(), name: path.basename(root), path: root };
      await store.saveProjects([...projects, project]);
    }
    return { state: await loadState(), projectId: project.id };
  });

  ipcMain.handle("thread:create", async (_event, input: CreateThreadInput) => {
    const text = cleanText(input?.text);
    const project = (await store.projects()).find((p) => p.id === input?.projectId);
    if (!project) throw new Error("Project not found.");

    let worktree: Worktree | undefined;
    if (input.worktreePath === null) {
      worktree = await createWorktree(project.path, branchName(text));
    } else {
      worktree = (await listWorktrees(project.path)).find((w) => w.path === input.worktreePath);
      if (!worktree) throw new Error("Worktree not found.");
    }

    const now = Date.now();
    const thread: Thread = {
      id: randomUUID(),
      projectId: project.id,
      worktreePath: worktree.path,
      worktreeLabel: worktree.label,
      title: text.split("\n")[0].trim().slice(0, 80),
      createdAt: now,
      updatedAt: now,
      messages: [{ id: randomUUID(), role: "user", text, createdAt: now }],
    };
    await store.saveThread(thread);
    return { state: await loadState(), threadId: thread.id };
  });

  ipcMain.handle("thread:send", async (_event, threadId: string, value: unknown) => {
    const text = cleanText(value);
    const thread = await requireThread(threadId);
    const now = Date.now();
    thread.messages.push({ id: randomUUID(), role: "user", text, createdAt: now });
    thread.updatedAt = now;
    await store.saveThread(thread);
    return loadState();
  });

  ipcMain.handle("thread:rename", async (_event, threadId: string, value: unknown) => {
    const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (!title) throw new Error("Name is empty.");
    const thread = await requireThread(threadId);
    thread.title = title;
    await store.saveThread(thread);
    return loadState();
  });

  ipcMain.handle("thread:archive", async (_event, threadId: string, archived: unknown) => {
    const thread = await requireThread(threadId);
    if (archived) thread.archivedAt = Date.now();
    else delete thread.archivedAt;
    await store.saveThread(thread);
    return loadState();
  });

  ipcMain.handle("thread:delete", async (event, threadId: string) => {
    const thread = await requireThread(threadId);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: MessageBoxOptions = {
      type: "warning",
      message: `Delete “${thread.title}”?`,
      detail: "This can’t be undone.",
      buttons: ["Delete", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    };
    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    if (response !== 0) return { state: await loadState(), deleted: false };
    await store.deleteThread(thread.id);
    return { state: await loadState(), deleted: true };
  });

  // Native context menu; the choice goes back to the page, which handles it.
  ipcMain.handle("thread:menu", (event, threadId: string) => {
    const choose = (action: ThreadMenuAction) => () => event.sender.send("thread:menu-action", threadId, action);
    Menu.buildFromTemplate([
      { label: "Rename", click: choose("rename") },
      { label: "Archive", click: choose("archive") },
      { type: "separator" },
      { label: "Delete…", click: choose("delete") },
    ]).popup({ window: BrowserWindow.fromWebContents(event.sender) ?? undefined });
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 760,
    minHeight: 480,
    title: "Efficient Worktrees",
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#191817" : "#ffffff",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 16 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !hidden,
    },
  });

  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  if (smokeTest) {
    win.webContents.once("did-finish-load", () => void runSmokeTest(win));
  } else if (!hidden) {
    win.once("ready-to-show", () => win.show());
  }
  return win;
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    const rendered = await win.webContents.executeJavaScript(`new Promise((resolve) => {
      const start = Date.now();
      (function check() {
        if (document.querySelector(".sidebar") && typeof window.api?.getState === "function") resolve(true);
        else if (Date.now() - start > 5000) resolve(false);
        else setTimeout(check, 50);
      })();
    })`);
    if (!rendered) throw new Error("the sidebar never rendered");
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

app.whenReady().then(async () => {
  store = new Store(await dataDir());
  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
