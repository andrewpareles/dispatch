import { app, BrowserWindow, dialog, Menu, nativeTheme, shell } from "electron";
import path from "node:path";
import { newId } from "../shared/model";
import { Agents } from "./agents";
import { registerBoard } from "./board/register-board";
import { Chats } from "./chats";
import { stopChildren } from "./children";
import { registerCloud } from "./cloud";
import { git } from "./git";
import { emit, handle } from "./ipc";
import { allowAll, answer, live, stopAi } from "./live";
import { quiet } from "./quiet";
import { Store } from "./store";

// --hidden keeps the window hidden (tests, see quiet.ts); --mock-ai runs the mock agent in place of real ones.
const store = new Store(process.env.DISPATCH_DATA_DIR ?? path.join(app.getPath("appData"), "dispatch"));
const agents = new Agents({ dir: store.dir, mocked: process.argv.includes("--mock-ai") });
const chats = new Chats({ store, agents, settings: () => store.app.get() });

const orgs = registerCloud(store);
registerBoard({ store, chats, agents, orgs });

// The account shown's: Personal's, or an org's.
handle("projects", async () => {
  const { account } = await store.app.get();
  return (await store.projects.get()).filter((p) => p.orgId === account);
});
// Added to the account shown: Personal, or an org.
handle("addProject", async (folder) => {
  const picked = folder ?? (await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] })).filePaths[0];
  if (!picked) return null;
  const repo = await git(picked, "rev-parse", "--show-toplevel").catch(() => Promise.reject(new Error(`${path.basename(picked)} isn't a git repository.`)));
  const project = { id: newId(), name: path.basename(repo.trim()), path: repo.trim(), orgId: (await store.app.get()).account };
  await store.projects.update((list) => void list.push(project));
  return project;
});
handle("renameProject", (id, name) =>
  store.projects.update((list) => {
    for (const project of list) if (project.id === id) project.name = name;
  }),
);
// Where a shared project's repo is on this Mac: on this Mac alone.
handle("locateProject", async (id) => {
  const picked = (await dialog.showOpenDialog({ properties: ["openDirectory"] })).filePaths[0];
  if (!picked) return;
  const repo = (await git(picked, "rev-parse", "--show-toplevel").catch(() => Promise.reject(new Error(`${path.basename(picked)} isn't a git repository.`)))).trim();
  await store.projects.update((list) => {
    for (const project of list) if (project.id === id) project.path = repo;
  });
  emit("board", id);
});
handle("removeProject", (id) =>
  store.projects.update((list) => {
    list.splice(0, list.length, ...list.filter((p) => p.id !== id));
  }),
);
handle("chat", (id) => chats.get(id));
handle("stop", (id) => chats.stop(id));
handle("answer", answer);
handle("live", live);
handle("stopAi", stopAi);
handle("agents", () => agents.info());
handle("appSettings", () => store.app.get());
handle("saveAppSettings", async (patch) => {
  const settings = await store.app.update((s) => Object.assign(s, patch));
  nativeTheme.themeSource = settings.theme;
  if (settings.autoApprove) allowAll();
});

const WIDTH = 1200;
const HEIGHT = 780;
const MIN_WIDTH = 760;
const MIN_HEIGHT = 480;
const TRAFFIC_LIGHTS_AT = 16;

function createWindow(): void {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: "Dispatch",
    show: false,
    acceptFirstMouse: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#191817" : "#ffffff",
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: TRAFFIC_LIGHTS_AT, y: TRAFFIC_LIGHTS_AT } } : {}),
    webPreferences: { preload: path.join(__dirname, "..", "preload", "preload.js"), contextIsolation: true, sandbox: true, backgroundThrottling: !quiet },
  });
  // Links open in the user's browser; the window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  void win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  if (!quiet) win.once("ready-to-show", () => win.show());
}

const menu = Menu.buildFromTemplate([
  { role: "appMenu", submenu: [{ role: "about" }, { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => emit("openSettings") }, { type: "separator" }, { role: "hide" }, { role: "quit" }] },
  { role: "editMenu" },
  { role: "viewMenu" },
  { role: "windowMenu" },
]);

void app.whenReady().then(async () => {
  nativeTheme.themeSource = (await store.app.get()).theme;
  Menu.setApplicationMenu(menu);
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on("window-all-closed", () => app.quit());
app.on("will-quit", stopChildren);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => app.quit());
