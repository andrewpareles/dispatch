import { app } from "electron";

/** How often the app, while it's open, looks for a newer release. */
const HOURLY = 60 * 60 * 1000;

/**
 * Keeps the packaged app up to date: as it starts, then hourly while it's open, it looks for a newer release (on GitHub, as
 * electron-builder.yml's publish says, by the release's latest-mac.yml), downloads its zip in the background, and puts it in as
 * the app quits (Squirrel.Mac's ShipIt swaps the app once it's gone), so it next opens as the new version. Once one's downloaded,
 * it stops looking. Run from source, it never looks.
 */
export async function keepUpdated(): Promise<void> {
  if (!app.isPackaged) return;
  // Only now, as it takes a while to load. Its autoUpdater is a getter, which isn't one of the names import() finds.
  const { autoUpdater } = (await import("electron-updater")).default;
  // None found (offline, or GitHub not answering): the next look, then. The error's logged.
  const look = () => autoUpdater.checkForUpdates().then((check) => check?.downloadPromise).catch(() => {});
  const hourly = setInterval(look, HOURLY);
  autoUpdater.once("update-downloaded", () => clearInterval(hourly));
  await look();
}
