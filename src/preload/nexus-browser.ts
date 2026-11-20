import { contextBridge, ipcRenderer } from "electron"
import type { BrowserPaneAPI, BrowserPaneState } from "@opencode/nexus-ui/browser-pane"

const api: BrowserPaneAPI = {
  refresh: () => ipcRenderer.invoke("nexus-browser-refresh"),
  layout: (bounds) => ipcRenderer.invoke("nexus-browser-layout", bounds),
  command: (action) => ipcRenderer.invoke("nexus-browser-command", action),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, state: BrowserPaneState) => listener(state)
    ipcRenderer.on("nexus-browser-state", receive)
    return () => ipcRenderer.removeListener("nexus-browser-state", receive)
  },
}

contextBridge.exposeInMainWorld("nexusBrowser", api)
