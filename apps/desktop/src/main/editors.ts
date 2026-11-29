import { ipcMain, nativeImage, shell } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DefaultEditor, Editor } from "../shared/types";
import { readJson, writeJson } from "./store";

const exec = promisify(execFile);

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

const icons = new Map<string, Promise<string | null>>();

/** An app's own icon as Finder shows it (getFileIcon gives every app the same one), as a data URL. */
function iconOf(at: string): Promise<string | null> {
  let icon = icons.get(at);
  if (!icon) {
    icon = nativeImage.createThumbnailFromPath(at, { width: 64, height: 64 }).then(
      (image) => image.resize({ width: 32, height: 32, quality: "best" }).toDataURL(),
      () => null,
    );
    icons.set(at, icon);
  }
  return icon;
}

/** The editors installed, each with its app's icon. */
async function installedEditors(): Promise<Editor[]> {
  const found = EDITORS.flatMap(({ id, name, app: appName }) => {
    const at = appPath(appName);
    return at ? [{ id, name, at }] : [];
  });
  return Promise.all(found.map(async ({ id, name, at }) => ({ id, name, icon: await iconOf(at) })));
}

/** Opens the file in the editor, or ("system") in the app the system opens it with. */
async function openIn(editor: string, file: string): Promise<void> {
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

/** Opened in from a file's or a worktree's menu's first entry, as Settings › Editor has it: VS Code until another's picked. */
let chosen = "vscode";

/** An editor's id, or "system": the app the system opens each with. */
const isEditor = (id: unknown): id is string => typeof id === "string" && (id === "system" || EDITORS.some((e) => e.id === id));

const defaultEditor = (): DefaultEditor => ({ id: chosen, name: EDITORS.find((e) => e.id === chosen)?.name ?? null });

export async function registerEditorIpc(dir: string): Promise<void> {
  const file = path.join(dir, "editor.json");
  const saved = await readJson<{ editor?: unknown }>(file).catch(() => null);
  if (isEditor(saved?.editor)) chosen = saved.editor;
  ipcMain.handle("editor:get", () => defaultEditor());
  ipcMain.handle("editor:set", async (_event, next: unknown) => {
    if (!isEditor(next)) throw new Error("Unknown editor.");
    chosen = next;
    await writeJson(file, { editor: chosen });
    return defaultEditor();
  });
  ipcMain.handle("editors:list", () => installedEditors());
  ipcMain.handle("editors:open", (_event, editor: unknown, file: unknown) => {
    if (typeof editor !== "string" || typeof file !== "string" || !path.isAbsolute(file)) throw new Error("No such file.");
    return openIn(editor, file);
  });
}
