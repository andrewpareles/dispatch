import { app, BrowserWindow, ipcMain } from "electron";
import type { AppUpdate } from "../shared/types";

/** How often the app, while it's open, looks for a newer release. */
const HOURLY = 60 * 60 * 1000;

/** The newer version found, downloading or downloaded; null with none. */
let found: AppUpdate | null = null;
/** Puts the update in once it's downloaded, the app opening again as it: set once the app looks for one. */
let install: (() => Promise<void>) | null = null;
/** Looks for one now, rejecting if it can't (Settings' Check for updates): set once the app looks for one. */
let lookNow: (() => Promise<void>) | null = null;

/** Tells the windows of the newer version found, as it is now. */
function announce(update: AppUpdate): void {
  found = update;
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send("update:changed", found);
}

/**
 * Keeps the packaged app up to date: as it starts, then hourly while it's open, it looks for a newer release (on GitHub, as
 * electron-builder.yml's publish says, by the release's latest-mac.yml), downloads its zip in the background, and puts it in as
 * the app quits (Squirrel.Mac's ShipIt swaps the app once it's gone), so it next opens as the new version. Once one's downloaded,
 * it stops looking. The windows hear of one as it's found: Update, at the bottom of the sidebar, puts it in now, once it's
 * downloaded, and opens the app again as it; so does Settings' Update, where Check for updates looks at once. Run from source,
 * it never looks.
 */
export async function keepUpdated(): Promise<void> {
  ipcMain.handle("update:get", () => found);
  ipcMain.handle("update:install", () => install?.());
  // Check for updates: a look now, unless one's found already; then what's found, if anything.
  ipcMain.handle("update:check", async () => {
    if (!found) await lookNow?.();
    return found;
  });
  ipcMain.handle("app:version", () => app.getVersion());
  if (!app.isPackaged) return;
  // Only now, as it takes a while to load. Its autoUpdater is a getter, which isn't one of the names import() finds.
  const { autoUpdater } = (await import("electron-updater")).default;
  // The newest download, once a look has found one.
  let download: Promise<unknown> | null = null;
  install = async () => {
    if (!found) return;
    // Still coming: once it's here. One that failed fails this too, and the next look downloads it again.
    if (!found.downloaded) await download;
    // silently, and the app opens again after (Windows' installer would show itself and leave it closed; the Mac ignores both)
    autoUpdater.quitAndInstall(true, true);
  };
  autoUpdater.on("update-available", (info) => announce({ version: info.version, downloaded: false }));
  // A look: one found ("update-available", before it resolves) starts downloading. Offline, or GitHub not answering, it rejects.
  lookNow = async () => {
    const check = await autoUpdater.checkForUpdates();
    download = check?.downloadPromise ?? download;
  };
  // None found, or no answer: the next look, then. The error's logged.
  const look = async () => {
    await lookNow?.().catch(() => {});
    await download?.catch(() => {});
  };
  const hourly = setInterval(look, HOURLY);
  autoUpdater.once("update-downloaded", (info) => {
    clearInterval(hourly);
    announce({ version: info.version, downloaded: true });
  });
  await look();
}
