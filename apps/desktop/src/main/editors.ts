import { ipcMain, shell } from "electron";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Editor } from "../shared/types";
import { exec } from "./children";


/** The editors a file can open in, by their apps' names on macOS. */
const EDITORS = [
  { id: "vscode", name: "VS Code", app: "Visual Studio Code" },
  { id: "vscodium", name: "VSCodium", app: "VSCodium" },
  { id: "cursor", name: "Cursor", app: "Cursor" },
  { id: "windsurf", name: "Windsurf", app: "Windsurf" },
  { id: "zed", name: "Zed", app: "Zed" },
  { id: "xcode", name: "Xcode", app: "Xcode" },
];

/** Where an editor's app is, in /Applications or ~/Applications; null when it isn't there (or this isn't a Mac). */
function appPath(name: string): string | null {
  if (process.platform !== "darwin") return null;
  return [path.join("/Applications", `${name}.app`), path.join(os.homedir(), "Applications", `${name}.app`)].find((at) => existsSync(at)) ?? null;
}

/** The editors installed. */
function installedEditors(): Editor[] {
  return EDITORS.filter((e) => appPath(e.app)).map(({ id, name }) => ({ id, name }));
}

/**
 * Opens the file in the editor; in Finder ("finder"): a folder opened there, a file shown in its folder; or ("system") in
 * the app the system opens it with.
 */
async function openIn(editor: string, file: string): Promise<void> {
  if (editor === "finder") {
    const folder = (await stat(file).catch(() => null))?.isDirectory() ?? false;
    if (process.platform === "darwin") await exec("open", folder ? [file] : ["-R", file]);
    else if (!folder) shell.showItemInFolder(file);
    else {
      const error = await shell.openPath(file);
      if (error) throw new Error(error);
    }
    return;
  }
  const chosen = EDITORS.find((e) => e.id === editor);
  if (!chosen && editor !== "system") throw new Error("Unknown editor.");
  if (process.platform === "darwin") {
    const at = chosen ? appPath(chosen.app) : null;
    if (chosen && !at) throw new Error(`${chosen.name} isn’t installed.`);
    await exec("open", at ? ["-a", at, file] : [file]);
    return;
  }
  if (chosen) throw new Error(`${chosen.name} isn’t installed.`);
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
}

/** Open in, from a file's or a worktree's menu: the editors installed, and opening in one (or in the system's app). */
export function registerEditorIpc(): void {
  ipcMain.handle("editors:list", () => installedEditors());
  ipcMain.handle("editors:open", (_event, editor: unknown, file: unknown) => {
    if (typeof editor !== "string" || typeof file !== "string" || !path.isAbsolute(file)) throw new Error("No such file.");
    return openIn(editor, file);
  });
}
