import { BrowserWindow, nativeTheme } from "electron";
import path from "node:path";
import type { Theme } from "../shared/types";
import type { Handlers } from "./ipc";
import { readJson, writeJson } from "./store";

const isTheme = (value: unknown): value is Theme => value === "system" || value === "light" || value === "dark";

/** The window's color behind the page, matching the page's background (--bg). */
export const windowBackground = () => (nativeTheme.shouldUseDarkColors ? "#141416" : "#ffffff");

/** Light, dark, or the system's, for the whole app (the page, menus, dialogs): the saved one applied, so call it before any window opens. */
export async function appearance(dir: string) {
  const file = path.join(dir, "appearance.json");
  const saved = (await readJson<{ theme?: unknown }>(file).catch(() => null))?.theme;
  if (isTheme(saved)) nativeTheme.themeSource = saved;
  nativeTheme.on("updated", () => {
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(windowBackground());
  });
  return {
    getTheme: () => nativeTheme.themeSource,
    setTheme: async (theme) => {
      nativeTheme.themeSource = theme;
      await writeJson(file, { theme });
      return theme;
    },
  } satisfies Partial<Handlers>;
}
