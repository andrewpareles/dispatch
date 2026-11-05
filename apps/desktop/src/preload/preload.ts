import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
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
  markRead: (threadId) => ipcRenderer.invoke("thread:read", threadId),
  setThreadModel: (threadId, model) => ipcRenderer.invoke("thread:model", threadId, model),
  onStateChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("state:changed", handler);
    return () => ipcRenderer.removeListener("state:changed", handler);
  },
  deleteThread: (threadId) => ipcRenderer.invoke("thread:delete", threadId),
  getStatus: (projectId) => ipcRenderer.invoke("status:get", projectId),
  reorder: (kind, parent, ids) => ipcRenderer.invoke("layout:reorder", kind, parent, ids),
  setDot: (key, on) => ipcRenderer.invoke("layout:dot", key, on),
  getAiSettings: () => ipcRenderer.invoke("ai:settings"),
  saveApiKey: (provider, key) => ipcRenderer.invoke("ai:save-key", provider, key),
  clearApiKey: (provider) => ipcRenderer.invoke("ai:clear-key", provider),
  setModel: (modelId) => ipcRenderer.invoke("ai:set-model", modelId),
  reply: (threadId) => ipcRenderer.invoke("ai:reply", threadId),
  stopReply: (threadId) => ipcRenderer.invoke("ai:stop", threadId),
  onReplyChunk: (listener) => {
    const handler = (_event: IpcRendererEvent, ...args: Parameters<typeof listener>) => listener(...args);
    ipcRenderer.on("ai:chunk", handler);
    return () => ipcRenderer.removeListener("ai:chunk", handler);
  },
};

contextBridge.exposeInMainWorld("api", api);
