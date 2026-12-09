import { app, nativeImage, shell, type NativeImage } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AppSettings, Opener } from "../shared/ipc";
import { quiet } from "./quiet";
import type { JsonFile } from "./store";

/** The editors a file or folder can open in, the ones installed, as Codex and Claude Code list them; then Finder. */
const EDITORS: readonly { id: string; name: string; bundle: string }[] = [
  { id: "vscode", name: "VS Code", bundle: "Visual Studio Code.app" },
  { id: "cursor", name: "Cursor", bundle: "Cursor.app" },
  { id: "zed", name: "Zed", bundle: "Zed.app" },
  { id: "windsurf", name: "Windsurf", bundle: "Windsurf.app" },
  { id: "antigravity", name: "Antigravity", bundle: "Antigravity.app" },
];
const FINDER = { id: "finder", name: "Finder", path: "/System/Library/CoreServices/Finder.app" };
const VSCODE = "vscode";
/** Icons are drawn at 16 px; 64 px stays sharp on any screen. */
const ICON_PX = 64;
const run = promisify(execFile);

interface Found extends Opener {
  path: string;
}

/** An app's own icon: its Quick Look thumbnail (Electron's file icons go by extension, a blank app icon for every app). */
function iconOf(bundle: string): Promise<NativeImage> {
  return nativeImage.createThumbnailFromPath(bundle, { width: ICON_PX, height: ICON_PX }).catch(() => app.getFileIcon(bundle));
}

/** Where an app is installed, if it is. */
function installed(bundle: string): string | null {
  return [path.join("/Applications", bundle), path.join(os.homedir(), "Applications", bundle)].find((at) => fs.existsSync(at)) ?? null;
}

/** The apps files and folders open in, each with its own icon, and the one they open in now: the one picked last. */
export class Openers {
  private found: Promise<Found[]> | null = null;

  constructor(private readonly settings: JsonFile<AppSettings>) {}

  async list(): Promise<{ apps: Opener[]; chosen: string }> {
    const apps = await this.apps();
    return { apps: apps.map(({ id, name, icon }) => ({ id, name, icon })), chosen: (await this.chosen()).id };
  }

  /** Opens a file or folder in an app, the chosen one if none is named; Finder shows it in its folder. */
  async open(file: string, appId: string | null): Promise<void> {
    const opener = (await this.apps()).find((a) => a.id === appId) ?? (await this.chosen());
    if (quiet) return;
    if (opener.id === FINDER.id) shell.showItemInFolder(file);
    else await run("open", ["-a", opener.path, file]);
  }

  /** The app picked last, else VS Code, else the first editor found, else Finder. */
  private async chosen(): Promise<Found> {
    const apps = await this.apps();
    const { editor } = await this.settings.get();
    const chosen = apps.find((a) => a.id === editor) ?? apps.find((a) => a.id === VSCODE) ?? apps.find((a) => a.id !== FINDER.id) ?? apps.find((a) => a.id === FINDER.id);
    if (!chosen) throw new Error("There's no app to open it in.");
    return chosen;
  }

  private apps(): Promise<Found[]> {
    this.found ??= this.look();
    return this.found;
  }

  /** The editors installed, then Finder, each with its own icon. */
  private async look(): Promise<Found[]> {
    const listed = [...EDITORS.flatMap(({ id, name, bundle }) => [installed(bundle)].flatMap((at) => (at ? [{ id, name, path: at }] : []))), FINDER];
    return Promise.all(listed.map(async (a) => ({ ...a, icon: (await iconOf(a.path)).toDataURL() })));
  }
}
