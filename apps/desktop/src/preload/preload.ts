import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../shared/types";

// Everything the page can do goes through these calls (see registerIpc in main.ts).
const api: Api = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke("state:get"),
  addProject: () => ipcRenderer.invoke("project:add"),
  createThread: (input) => ipcRenderer.invoke("thread:create", input),
  sendMessage: (threadId, text) => ipcRenderer.invoke("thread:send", threadId, text),
};

contextBridge.exposeInMainWorld("api", api);
