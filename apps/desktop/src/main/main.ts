import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentKind, AppState, CreateThreadInput, Project, SortableKind, Thread, Worktree } from "../shared/types";
import { findAgentThreads, isAgentKind, readAgentThread } from "./chats";
import { isModel, registerAiIpc, replyingThreads } from "./ai";
import { registerAppearance, windowBackground } from "./appearance";
import { handleShortcuts } from "./shortcuts";
import { pendingApprovals } from "./approvals";
import { registerBrowserIpc } from "./browser";
import { createWorktree, deleteWorktree, listWorktrees, mainWorktreePath } from "./git";
import { arrange, sameList, serialized } from "./layout";
import { projectStatus, uncommittedDiff } from "./status";
import { Store, type StoredProject } from "./store";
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
// A data dir given for tests also gets Chromium's own storage (localStorage, the browser pane's
// cookies), so a test run never touches the real profile.
if (process.env.EFFICIENT_WORKTREES_DATA_DIR) {
  app.setPath("userData", path.join(process.env.EFFICIENT_WORKTREES_DATA_DIR, "chromium"));
}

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

/** The project's worktrees in the sidebar: not the repository's own checkout, nor archived ones. */
async function shownWorktrees(project: StoredProject): Promise<Worktree[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  const archived = new Set(layout.archivedWorktrees);
  return (await projectWorktrees(project, threads)).filter((w) => !w.isMain && !archived.has(w.path));
}

/**
 * Projects and their worktrees in sidebar order: the order the user dragged them into, with
 * anything new on top, and that position saved so it stays put afterwards. Chats oldest first.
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

    const archived = new Set(layout.archivedWorktrees);
    const projects = await Promise.all(
      ordered.items.map(async (project): Promise<Project> => {
        // Not the repository's own checkout: the app shows only its worktrees.
        const worktrees = (await projectWorktrees(project, threads)).filter((w) => !w.isMain);
        worktrees.sort((a, b) => a.label.localeCompare(b.label));
        const arranged = arrange(worktrees, (w) => w.path, layout.worktrees[project.id]);
        layout.worktrees[project.id] = keep(layout.worktrees[project.id], arranged.order);
        // Archived ones keep their place in the order, for when they're back.
        return {
          ...project,
          worktrees: arranged.items.filter((w) => !archived.has(w.path)),
          archived: arranged.items.filter((w) => archived.has(w.path)),
        };
      }),
    );

    if (changed) await store.saveLayout(layout);
    return {
      projects,
      threads: threads.sort((a, b) => a.createdAt - b.createdAt),
      agentTabs: layout.agentTabs,
      replying: replyingThreads(),
      approvals: pendingApprovals(),
    };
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

async function registerIpc(): Promise<void> {
  await registerAiIpc(store, stateChanged);
  registerTerminalIpc();
  registerBrowserIpc();

  ipcMain.handle("state:get", () => loadState());

  ipcMain.handle("project:suggest", async () =>
    suggestProjects((await store.projects()).filter((p) => !p.removedAt).map((p) => p.path)),
  );

  ipcMain.handle("project:add", async (event, dir?: unknown) => {
    let folder = typeof dir === "string" ? dir : "";
    if (!folder) {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = { properties: ["openDirectory" as const] };
      const choice = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (choice.canceled || choice.filePaths.length === 0) return { state: await loadState(), projectId: null };
      folder = choice.filePaths[0];
    }

    let root: string;
    try {
      root = await mainWorktreePath(folder);
    } catch (err) {
      // Not a repository: an answer for the app to show, not a failure.
      return { state: await loadState(), projectId: null, error: (err as Error).message };
    }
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

  /** A worktree that can be deleted (not the main one), with its chats. */
  async function deletable(projectId: unknown, worktreePath: unknown) {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project) throw new Error("Project not found.");
    const worktree = (await listWorktrees(project.path)).find((w) => w.path === worktreePath);
    if (worktree?.isMain) throw new Error("The main worktree can't be deleted.");
    const chats = (await store.threads()).filter((t) => t.projectId === project.id && t.worktreePath === worktreePath);
    if (!worktree && chats.length === 0) throw new Error("Worktree not found.");
    return { project, worktree, chats, label: worktree?.label ?? chats[0].worktreeLabel };
  }

  ipcMain.handle("worktree:deletion", async (_event, projectId: unknown, worktreePath: unknown) => {
    const { worktree, chats, label } = await deletable(projectId, worktreePath);
    const parts: string[] = [];
    if (worktree) parts.push("its folder");
    if (worktree?.branch) parts.push(`the ${worktree.branch} branch`);
    if (chats.length > 0) parts.push(chats.length === 1 ? "its chat" : `its ${chats.length} chats`);
    return { label, detail: `This deletes ${list.format(parts)}. This is irreversible.` };
  });

  ipcMain.handle("worktree:delete", async (_event, projectId: unknown, worktreePath: unknown) => {
    const { project, worktree, chats } = await deletable(projectId, worktreePath);
    const failure = worktree ? await deleteWorktree(project.path, worktree).then(() => null, (err: Error) => err) : null;
    // The chats go with the folder; if it's still there, they stay.
    const remaining = await listWorktrees(project.path).catch(() => null);
    const deleted = remaining !== null && !remaining.some((w) => w.path === worktreePath);
    if (deleted) await Promise.all(chats.map((t) => store.deleteThread(t.id)));
    if (failure) throw failure; // for the app to show, once the chats are settled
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

  ipcMain.handle("thread:delete", async (_event, threadId: string) => {
    const thread = await requireThread(threadId);
    await store.deleteThread(thread.id);
    return loadState();
  });

  ipcMain.handle("status:get", async (_event, projectId: string) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project) return {};
    return projectStatus(project.path, await shownWorktrees(project));
  });

  ipcMain.handle("agents:threads", async (_event, projectId: string) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project) return [];
    return findAgentThreads((await shownWorktrees(project)).map((w) => w.path));
  });

  ipcMain.handle("agents:read", (_event, agent: unknown, id: unknown) => {
    if (typeof agent !== "string" || typeof id !== "string") throw new Error("No such chat.");
    return readAgentThread(agent as AgentKind, id);
  });

  ipcMain.handle("diff:get", (_event, worktreePath: unknown) => {
    if (typeof worktreePath !== "string" || !path.isAbsolute(worktreePath)) throw new Error("No such folder.");
    return uncommittedDiff(worktreePath);
  });

  ipcMain.handle("layout:reorder", async (_event, kind: SortableKind, parent: string | null, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) throw new Error("Invalid order.");
    await serialized(async () => {
      const layout = await store.layout();
      if (kind === "project") layout.projects = ids;
      else if (kind === "worktree" && parent) layout.worktrees[parent] = ids;
      else throw new Error("Invalid list.");
      await store.saveLayout(layout);
    });
    return loadState();
  });

  ipcMain.handle("worktree:archive", async (_event, projectId: unknown, worktreePath: unknown, archived: unknown) => {
    const project = (await store.projects()).find((p) => p.id === projectId);
    if (!project || typeof worktreePath !== "string" || typeof archived !== "boolean") throw new Error("No such worktree.");
    // The main worktree is the repository itself.
    if (path.resolve(worktreePath) === path.resolve(project.path)) throw new Error("The default working tree stays.");
    await serialized(async () => {
      const layout = await store.layout();
      const others = layout.archivedWorktrees.filter((p) => p !== worktreePath);
      layout.archivedWorktrees = archived ? [...others, worktreePath] : others;
      await store.saveLayout(layout);
    });
    return loadState();
  });

  ipcMain.handle("layout:agentTab", async (_event, agent: unknown, id: unknown, open: unknown) => {
    if (!isAgentKind(agent) || typeof id !== "string" || !/^[\w.:-]+$/.test(id) || typeof open !== "boolean") throw new Error("No such chat.");
    await serialized(async () => {
      const layout = await store.layout();
      layout.agentTabs[`${agent}:${id}`] = open;
      await store.saveLayout(layout);
    });
    return loadState();
  });
}

/** Electron's default menus, with Settings… (⌘,) where the platform keeps it, and Close Window on ⇧⌘W: ⌘W closes a chat's tab. */
function setMenu(): void {
  const settings: MenuItemConstructorOptions = {
    id: "settings",
    label: "Settings…",
    accelerator: "CmdOrCtrl+,",
    click: () => (BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.webContents.send("settings:open"),
  };
  const separator = { type: "separator" } as const;
  const closeWindow: MenuItemConstructorOptions = { role: "close", accelerator: "CmdOrCtrl+Shift+W" };
  const template: MenuItemConstructorOptions[] =
    process.platform === "darwin"
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              separator,
              settings,
              separator,
              { role: "services" },
              separator,
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              separator,
              { role: "quit" },
            ],
          },
          { label: "File", submenu: [closeWindow] },
          { role: "editMenu" },
          { role: "viewMenu" },
          { role: "windowMenu" },
        ]
      : [
          { label: "File", submenu: [settings, separator, { role: "quit" }] },
          { role: "editMenu" },
          { role: "viewMenu" },
          { label: "Window", submenu: [{ role: "minimize" }, closeWindow] },
        ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 760,
    minHeight: 480,
    title: "Efficient Worktrees",
    show: false,
    backgroundColor: windowBackground(),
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
  handleShortcuts(win, win.webContents, false);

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
  await registerIpc();
  await registerAppearance(store.dir);
  setMenu();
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
