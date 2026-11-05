import { contextBridge } from "electron";

// The only things the page can see from the app. Add IPC calls here as the app grows.
contextBridge.exposeInMainWorld("desktop", {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
});
