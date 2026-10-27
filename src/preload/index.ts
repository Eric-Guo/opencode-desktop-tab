import type { DesktopProxySettings } from "@opencode/desktop/extension"
import { contextBridge, ipcRenderer } from "electron"

contextBridge.exposeInMainWorld("desktopTabAccount", {
  signIn: (credentials: { username: string; password: string }) =>
    ipcRenderer.invoke("desktop-tabs-account", "sign-in", credentials),
  currentUser: () => ipcRenderer.invoke("desktop-tabs-account", "current-user"),
})

contextBridge.exposeInMainWorld("sigmaSettings", {
  get: () => ipcRenderer.invoke("desktop-tabs-settings"),
  set: (provider: string) => ipcRenderer.invoke("desktop-tabs-settings", provider),
  getProxy: () => ipcRenderer.invoke("desktop-tabs-proxy", "get"),
  setProxy: (settings: DesktopProxySettings) => ipcRenderer.invoke("desktop-tabs-proxy", "set", settings),
  restart: () => ipcRenderer.invoke("desktop-tabs-proxy", "restart"),
})
