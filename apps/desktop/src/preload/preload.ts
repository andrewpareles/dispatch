import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Bridge } from "../shared/ipc";

// The window's one way to the main process: its calls by name, and its messages (see shared/ipc.ts).
const bridge: Bridge = {
  platform: process.platform,
  invoke: (name, ...args) => ipcRenderer.invoke(name, ...args),
  on: (name, listener) => {
    const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...args);
    ipcRenderer.on(name, handler);
    return () => void ipcRenderer.removeListener(name, handler);
  },
};
contextBridge.exposeInMainWorld("dispatch", bridge);
