import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../shared/types";

// Everything the page can do goes through these calls (see registerIpc in main.ts).
const api: Api = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke("state:get"),
  suggestProjects: () => ipcRenderer.invoke("project:suggest"),
  addProject: (path) => ipcRenderer.invoke("project:add", path),
  removeProject: (projectId) => ipcRenderer.invoke("project:remove", projectId),
  deleteWorktree: (projectId, worktreePath) => ipcRenderer.invoke("worktree:delete", projectId, worktreePath),
  createThread: (input) => ipcRenderer.invoke("thread:create", input),
  sendMessage: (threadId, text) => ipcRenderer.invoke("thread:send", threadId, text),
  renameThread: (threadId, title) => ipcRenderer.invoke("thread:rename", threadId, title),
  archiveThread: (threadId, archived) => ipcRenderer.invoke("thread:archive", threadId, archived),
  deleteThread: (threadId) => ipcRenderer.invoke("thread:delete", threadId),
  getStatus: (projectId) => ipcRenderer.invoke("status:get", projectId),
  reorder: (kind, parent, ids) => ipcRenderer.invoke("layout:reorder", kind, parent, ids),
  setDot: (key, on) => ipcRenderer.invoke("layout:dot", key, on),
};

contextBridge.exposeInMainWorld("api", api);
