import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell, type MessageBoxOptions, type WebContents } from "electron";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AppState, CreateThreadInput, Project, SortableKind, Thread, Worktree } from "../shared/types";
import { isModel, registerAiIpc, replyingThreads } from "./ai";
import { pendingApprovals } from "./approvals";
import { registerBrowserIpc } from "./browser";
import { createWorktree, deleteWorktree, listWorktrees, mainWorktreePath } from "./git";
import { arrange, sameList, serialized } from "./layout";
import { projectStatus } from "./status";
import { Store } from "./store";
import { suggestProjects } from "./suggestions";
import { stopAllTasks } from "./tasks";
import { closeTerminals, registerTerminalIpc } from "./terminal";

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

/** Worktrees as git lists them, plus any a chat still points at after git forgot them. */
async function projectWorktrees(project: { id: string; path: string }, threads: Thread[]): Promise<Worktree[]> {
  const worktrees = await listWorktrees(project.path).catch(() => [] as Worktree[]);
  for (const t of threads) {
    if (t.projectId === project.id && !worktrees.some((w) => w.path === t.worktreePath)) {
      worktrees.push({ path: t.worktreePath, label: t.worktreeLabel, branch: null, isMain: false });
    }
  }
  return worktrees;
}

/**
 * Everything in sidebar order. Lists keep the order the user dragged them into; anything
 * new goes on top and that position is saved, so it stays put afterwards.
 */
function loadState(): Promise<AppState> {
  return serialized(async () => {
    const [allProjects, allThreads, layout] = await Promise.all([store.projects(), store.threads(), store.layout()]);
    // Removed projects stay on file, chats and all, in case they're added again.
    const stored = allProjects.filter((p) => !p.removedAt);
    const shown = new Set(stored.map((p) => p.id));
    const threads = allThreads.filter((t) => shown.has(t.projectId));
    let changed = false;
    const keep = (saved: string[] | undefined, order: string[]) => {
      if (!sameList(saved, order)) changed = true;
      return order;
    };

    // Newly added projects are at the end of projects.json, so reverse to put the newest first.
    const ordered = arrange([...stored].reverse(), (p) => p.id, layout.projects);
    layout.projects = keep(layout.projects, ordered.order);

    const projects = await Promise.all(
      ordered.items.map(async (project): Promise<Project> => {
        const worktrees = await projectWorktrees(project, threads);
        worktrees.sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.label.localeCompare(b.label));
        const arranged = arrange(worktrees, (w) => w.path, layout.worktrees[project.id]);
        layout.worktrees[project.id] = keep(layout.worktrees[project.id], arranged.order);
        return { ...project, worktrees: arranged.items };
      }),
    );

    // Chats per worktree, newest first for ones not placed yet.
    const byWorktree = new Map<string, Thread[]>();
    for (const t of [...threads].sort((a, b) => b.createdAt - a.createdAt)) {
      byWorktree.set(t.worktreePath, [...(byWorktree.get(t.worktreePath) ?? []), t]);
    }
    const orderedThreads: Thread[] = [];
    for (const [worktreePath, list] of byWorktree) {
      const arranged = arrange(list, (t) => t.id, layout.chats[worktreePath]);
      layout.chats[worktreePath] = keep(layout.chats[worktreePath], arranged.order);
      orderedThreads.push(...arranged.items);
    }
    for (const worktreePath of Object.keys(layout.chats)) {
      if (!byWorktree.has(worktreePath)) {
        delete layout.chats[worktreePath];
        changed = true;
      }
    }

    if (changed) await store.saveLayout(layout);
    return { projects, threads: orderedThreads, dots: layout.dots, replying: replyingThreads(), approvals: pendingApprovals() };
  });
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

/** A message box on the window that asked, if it's still open. */
function messageBox(sender: WebContents, options: MessageBoxOptions) {
  const win = BrowserWindow.fromWebContents(sender);
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

const list = new Intl.ListFormat("en", { type: "conjunction" });

/** Changes a saved chat, serialized with every other write to it (replies too), so none is lost. */
function updateThread(id: unknown, change: (thread: Thread) => void): Promise<void> {
  return serialized(async () => {
    const thread = await requireThread(id);
    change(thread);
    await store.saveThread(thread);
  });
}

/** Tells every window the state changed without it asking, so it fetches it again. */
function stateChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("state:changed");
}

function registerIpc(): void {
  registerAiIpc(store, stateChanged);
  registerTerminalIpc();
  registerBrowserIpc();

  ipcMain.handle("state:get", () => loadState());

  ipcMain.handle("project:suggest", async () =>
    suggestProjects((await store.projects()).filter((p) => !p.removedAt).map((p) => p.path)),
  );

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
    } else if (project.removedAt) {
      delete project.removedAt;
      await store.saveProjects(projects);
    }
    return { state: await loadState(), projectId: project.id };
  });

  ipcMain.handle("project:remove", async (_event, projectId: unknown) => {
    const projects = await store.projects();
    const project = projects.find((p) => p.id === projectId);
    if (!project) throw new Error("Project not found.");
    project.removedAt = Date.now();
    await store.saveProjects(projects);
    return loadState();
  });

  ipcMain.handle("worktree:delete", async (event, projectId: unknown, worktreePath: unknown) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project) throw new Error("Project not found.");
    const worktree = (await listWorktrees(project.path)).find((w) => w.path === worktreePath);
    if (worktree?.isMain) throw new Error("The main worktree can't be deleted.");
    const chats = (await store.threads()).filter((t) => t.projectId === project.id && t.worktreePath === worktreePath);
    if (!worktree && chats.length === 0) throw new Error("Worktree not found.");

    const label = worktree?.label ?? chats[0].worktreeLabel;
    const parts: string[] = [];
    if (worktree) parts.push("its folder");
    if (worktree?.branch) parts.push(`the ${worktree.branch} branch`);
    if (chats.length > 0) parts.push(chats.length === 1 ? "its chat" : `its ${chats.length} chats`);
    const { response } = await messageBox(event.sender, {
      type: "warning",
      message: `Delete “${label}”?`,
      detail: `This deletes ${list.format(parts)}. This is irreversible.`,
      buttons: ["Delete", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return { state: await loadState(), deleted: false };

    if (worktree) {
      await deleteWorktree(project.path, worktree).catch((err: Error) =>
        messageBox(event.sender, { type: "error", message: `Couldn’t delete “${label}”`, detail: err.message }),
      );
    }
    // The chats go with the folder; if it's still there, they stay.
    const remaining = await listWorktrees(project.path).catch(() => null);
    const deleted = remaining !== null && !remaining.some((w) => w.path === worktreePath);
    if (deleted) await Promise.all(chats.map((t) => store.deleteThread(t.id)));
    return { state: await loadState(), deleted };
  });

  ipcMain.handle("thread:create", async (_event, input: CreateThreadInput) => {
    const text = cleanText(input?.text);
    const project = (await store.projects()).find((p) => p.id === input?.projectId);
    if (!project) throw new Error("Project not found.");

    let worktree: Worktree | undefined;
    if (input.worktreePath === null) {
      const name = typeof input.worktreeName === "string" && input.worktreeName.trim() ? input.worktreeName : text;
      worktree = await createWorktree(project.path, branchName(name));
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
      model: isModel(input.model) ? input.model : undefined,
      messages: [{ id: randomUUID(), role: "user", text, createdAt: now }],
    };
    await store.saveThread(thread);
    return { state: await loadState(), threadId: thread.id };
  });

  ipcMain.handle("thread:send", async (_event, threadId: string, value: unknown) => {
    const text = cleanText(value);
    await updateThread(threadId, (thread) => {
      const now = Date.now();
      thread.messages.push({ id: randomUUID(), role: "user", text, createdAt: now });
      thread.updatedAt = now;
    });
    return loadState();
  });

  ipcMain.handle("thread:rename", async (_event, threadId: string, value: unknown) => {
    const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (!title) throw new Error("Name is empty.");
    await updateThread(threadId, (thread) => {
      thread.title = title;
    });
    return loadState();
  });

  ipcMain.handle("thread:archive", async (_event, threadId: string, archived: unknown) => {
    await updateThread(threadId, (thread) => {
      if (archived) thread.archivedAt = Date.now();
      else delete thread.archivedAt;
    });
    return loadState();
  });

  ipcMain.handle("thread:model", async (_event, threadId: string, model: unknown) => {
    if (!isModel(model)) throw new Error("Unknown model.");
    await updateThread(threadId, (thread) => {
      thread.model = model;
    });
    return loadState();
  });

  ipcMain.handle("thread:read", async (_event, threadId: string) => {
    await updateThread(threadId, (thread) => {
      thread.readAt = Date.now();
    });
    return loadState();
  });

  ipcMain.handle("thread:delete", async (event, threadId: string) => {
    const thread = await requireThread(threadId);
    const { response } = await messageBox(event.sender, {
      type: "warning",
      message: `Delete “${thread.title}”?`,
      detail: "This can’t be undone.",
      buttons: ["Delete", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return { state: await loadState(), deleted: false };
    await store.deleteThread(thread.id);
    return { state: await loadState(), deleted: true };
  });

  ipcMain.handle("status:get", async (_event, projectId: string) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project) return {};
    return projectStatus(project.path, await projectWorktrees(project, await store.threads()));
  });

  ipcMain.handle("layout:reorder", async (_event, kind: SortableKind, parent: string | null, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) throw new Error("Invalid order.");
    await serialized(async () => {
      const layout = await store.layout();
      if (kind === "project") layout.projects = ids;
      else if (kind === "worktree" && parent) layout.worktrees[parent] = ids;
      else if (kind === "chat" && parent) layout.chats[parent] = ids;
      else throw new Error("Invalid list.");
      await store.saveLayout(layout);
    });
    return loadState();
  });

  ipcMain.handle("layout:dot", async (_event, key: unknown, on: unknown) => {
    if (typeof key !== "string" || !/^(project|worktree|chat):./.test(key)) throw new Error("Invalid item.");
    await serialized(async () => {
      const layout = await store.layout();
      layout.dots = on ? [...new Set([...layout.dots, key])] : layout.dots.filter((d) => d !== key);
      await store.saveLayout(layout);
    });
    return loadState();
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

  // Links in replies open in the user's browser; the app's window never navigates away. (The
  // browser panel's page is a separate web contents, which navigates freely.)
  const openOutside = (url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => {
    event.preventDefault();
    openOutside(event.url);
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

// Background tasks and terminal shells end with the app.
app.on("before-quit", () => {
  stopAllTasks();
  closeTerminals();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
