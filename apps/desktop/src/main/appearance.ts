import { BrowserWindow, ipcMain, nativeTheme } from "electron";
import path from "node:path";
import type { Theme } from "../shared/types";
import { readJson, writeJson } from "./store";

const THEMES: readonly string[] = ["system", "light", "dark"] satisfies Theme[];

/** The window's color behind the page, matching the page's background (--bg). */
export const windowBackground = () => (nativeTheme.shouldUseDarkColors ? "#141416" : "#ffffff");

/**
 * Light, dark, or whatever the system uses. Electron's theme source decides it for the whole
 * app: the page's prefers-color-scheme, menus and dialogs. Applies the saved one, so call it
 * before any window opens.
 */
export async function registerAppearance(dir: string): Promise<void> {
  const file = path.join(dir, "appearance.json");
  const saved = await readJson<{ theme?: string }>(file).catch(() => null);
  if (saved?.theme && THEMES.includes(saved.theme)) nativeTheme.themeSource = saved.theme as Theme;

  // Also when the system switches, while following it.
  nativeTheme.on("updated", () => {
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(windowBackground());
  });

  ipcMain.handle("theme:get", () => nativeTheme.themeSource);
  ipcMain.handle("theme:set", async (_event, theme: unknown) => {
    if (typeof theme !== "string" || !THEMES.includes(theme)) throw new Error("Unknown theme.");
    nativeTheme.themeSource = theme as Theme;
    await writeJson(file, { theme });
    return nativeTheme.themeSource;
  });
}
