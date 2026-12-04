import { contextBridge, ipcRenderer } from "electron"
import type { BrowserPaneAPI, BrowserPaneState } from "@opencode/nexus-ui/browser-pane"
import { channels } from "../shared/api"

const api: BrowserPaneAPI = {
  refresh: () => ipcRenderer.invoke(channels.nexusRefresh),
  layout: (bounds) => ipcRenderer.invoke(channels.nexusLayout, bounds),
  command: (action) => ipcRenderer.invoke(channels.nexusCommand, action),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, state: BrowserPaneState) => listener(state)
    ipcRenderer.on(channels.nexusState, receive)
    return () => ipcRenderer.removeListener(channels.nexusState, receive)
  },
}

contextBridge.exposeInMainWorld("nexusBrowser", api)
