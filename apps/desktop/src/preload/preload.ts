import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Api } from "../shared/types";

/** Subscribes to messages the main process sends on `channel`; returns the unsubscribe function. */
function listen<ARGS extends unknown[]>(channel: string, listener: (...args: ARGS) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as ARGS));
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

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
  onStateChanged: (listener) => listen("state:changed", listener),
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
  onReplyChunk: (listener) => listen("ai:chunk", listener),
  setAutoApprove: (on) => ipcRenderer.invoke("ai:set-auto-approve", on),
  answerApproval: (id, allowed) => ipcRenderer.invoke("ai:approve", id, allowed),

  terminalOpen: (cwd) => ipcRenderer.invoke("terminal:open", cwd),
  terminalInput: (cwd, data) => ipcRenderer.send("terminal:input", cwd, data),
  terminalResize: (cwd, cols, rows) => ipcRenderer.send("terminal:resize", cwd, cols, rows),
  terminalRun: (cwd, command) => ipcRenderer.invoke("terminal:run", cwd, command),
  onTerminalData: (listener) => listen("terminal:data", listener),
  onTerminalExit: (listener) => listen("terminal:exit", listener),

  browserBounds: (rect) => ipcRenderer.send("browser:bounds", rect),
  browserState: () => ipcRenderer.invoke("browser:state"),
  browserNavigate: (url) => ipcRenderer.invoke("browser:navigate", url),
  browserBack: () => ipcRenderer.send("browser:back"),
  browserForward: () => ipcRenderer.send("browser:forward"),
  browserReload: () => ipcRenderer.send("browser:reload"),
  onBrowserState: (listener) => listen("browser:state", listener),
  onShowPanel: (listener) => listen("panel:show", listener),
};

contextBridge.exposeInMainWorld("api", api);
