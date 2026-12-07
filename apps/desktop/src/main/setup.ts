import { ipcMain, nativeTheme } from "electron";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { SetupState } from "../shared/types";
import { readJson, writeJson } from "./store";

/** What the first run kept: the email given on the Welcome screen, and when. */
interface Setup {
  email: string;
  at: number;
}

/** An email, as far as it can be told without sending one: something, an @, a name with a dot in it. */
export const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** Whether the app was used before it asked for an email: projects added (projects.json is written for the first), or chats. */
async function usedBefore(dir: string): Promise<boolean> {
  const projects = await stat(path.join(dir, "projects.json")).then(
    () => true,
    () => false,
  );
  if (projects) return true;
  const threads = await readdir(path.join(dir, "threads")).catch(() => [] as string[]);
  return threads.some((name) => name.endsWith(".json"));
}

/**
 * The first run: until an email's given on the Welcome screen (or for someone who used the app before it asked), the window
 * shows that instead of the app, in the dark theme whatever the one chosen, which comes back once it's done. Call it after
 * the saved theme's applied (registerAppearance) and before the window opens, so the window starts out dark.
 */
export async function registerSetup(dir: string): Promise<void> {
  const file = path.join(dir, "setup.json");
  const saved = await readJson<Partial<Setup>>(file).catch(() => null);
  let needed = !(typeof saved?.email === "string" && isEmail(saved.email)) && !(await usedBefore(dir));
  const theme = nativeTheme.themeSource;
  if (needed) nativeTheme.themeSource = "dark";

  ipcMain.handle("setup:get", (): SetupState => ({ needed }));
  ipcMain.handle("setup:done", async (_event, email: unknown): Promise<SetupState> => {
    const value = typeof email === "string" ? email.trim() : "";
    if (!isEmail(value)) throw new Error("That isn’t an email address.");
    await writeJson(file, { email: value, at: Date.now() } satisfies Setup);
    if (needed) nativeTheme.themeSource = theme;
    needed = false;
    return { needed };
  });
}
