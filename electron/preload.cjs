const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("synqDesktop", {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke("synq:pick-folder"),
  getLinkedFolder: () => ipcRenderer.invoke("synq:get-linked-folder"),
  unlinkFolder: () => ipcRenderer.invoke("synq:unlink-folder"),
  rescanTree: () => ipcRenderer.invoke("synq:rescan-tree"),
  readFile: (relPath) => ipcRenderer.invoke("synq:read-file", relPath),
  writeFile: (relPath, content) =>
    ipcRenderer.invoke("synq:write-file", { relPath, content }),
  createEntry: (relPath, type) =>
    ipcRenderer.invoke("synq:create-entry", { relPath, type }),
  renameEntry: (oldRel, newRel) =>
    ipcRenderer.invoke("synq:rename-entry", { oldRel, newRel }),
  deleteEntry: (relPath) => ipcRenderer.invoke("synq:delete-entry", relPath),
  uploadProjectZip: (uploadUrl, token) =>
    ipcRenderer.invoke("synq:upload-zip", { uploadUrl, token }),
  onDiskEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("synq:disk-event", listener);
    return () => ipcRenderer.removeListener("synq:disk-event", listener);
  },
});
