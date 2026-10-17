import { contextBridge, ipcRenderer } from "electron"
import { copy } from "../shared/copy"
import type { SearchSettings } from "../shared/api"

contextBridge.exposeInMainWorld("sigmaSettings", {
  copy,
  get: (): Promise<SearchSettings> => ipcRenderer.invoke("desktop-tabs-settings"),
  set: (provider: string): Promise<SearchSettings> => ipcRenderer.invoke("desktop-tabs-settings", provider),
  openCode: () => ipcRenderer.invoke("desktop-tabs-settings", "opencode"),
  close: () => ipcRenderer.invoke("desktop-tabs-settings", "close"),
})
