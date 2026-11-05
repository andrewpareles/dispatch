import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Api, ThreadMenuAction } from "../shared/types";

// Everything the page can do goes through these calls (see registerIpc in main.ts).
const api: Api = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke("state:get"),
  suggestProjects: () => ipcRenderer.invoke("project:suggest"),
  addProject: (path) => ipcRenderer.invoke("project:add", path),
  createThread: (input) => ipcRenderer.invoke("thread:create", input),
  sendMessage: (threadId, text) => ipcRenderer.invoke("thread:send", threadId, text),
  renameThread: (threadId, title) => ipcRenderer.invoke("thread:rename", threadId, title),
  archiveThread: (threadId, archived) => ipcRenderer.invoke("thread:archive", threadId, archived),
  deleteThread: (threadId) => ipcRenderer.invoke("thread:delete", threadId),
  showThreadMenu: (threadId) => ipcRenderer.invoke("thread:menu", threadId),
  onThreadMenu: (listener) => {
    const handler = (_event: IpcRendererEvent, threadId: string, action: ThreadMenuAction) => listener(threadId, action);
    ipcRenderer.on("thread:menu-action", handler);
    return () => ipcRenderer.removeListener("thread:menu-action", handler);
  },
};

contextBridge.exposeInMainWorld("api", api);
