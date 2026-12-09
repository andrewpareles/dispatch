import { BrowserWindow, ipcMain } from "electron";
import type { Calls, Events } from "../shared/ipc";

/** Answers the window's call `name` (see Calls). */
export function handle<K extends keyof Calls>(name: K, answer: (...args: Parameters<Calls[K]>) => ReturnType<Calls[K]> | Promise<ReturnType<Calls[K]>>): void {
  ipcMain.handle(name, (_event, ...args: unknown[]) => answer(...(args as Parameters<Calls[K]>)));
}

/** Tells every window `name` (see Events). */
export function emit<K extends keyof Events>(name: K, ...args: Parameters<Events[K]>): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(name, ...args);
}
