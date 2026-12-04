import { contextBridge, ipcRenderer } from "electron"
import { channels, type ExternalTabAPI } from "../shared/api"

contextBridge.exposeInMainWorld("api", {
  awaitInitialization: () => ipcRenderer.invoke(channels.siteInitialization),
  getCybrosCurrentUser: () => ipcRenderer.invoke(channels.siteCurrentUser),
} satisfies ExternalTabAPI)
