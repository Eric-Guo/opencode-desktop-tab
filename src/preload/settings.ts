import { contextBridge, ipcRenderer } from "electron"
import { copy, settingsCopy } from "../shared/copy"
import type { SearchSettings } from "../shared/api"
import type { DesktopProxySettings, DesktopProxyStatus, DesktopProxyResult } from "@opencode/desktop/extension"

contextBridge.exposeInMainWorld("sigmaSettings", {
  copy,
  language: async () => {
    const locale: string = await ipcRenderer.invoke("desktop-tabs-settings", "locale")
    return { locale, copy: settingsCopy(locale) }
  },
  get: (): Promise<SearchSettings> => ipcRenderer.invoke("desktop-tabs-settings"),
  set: (provider: string): Promise<SearchSettings> => ipcRenderer.invoke("desktop-tabs-settings", provider),
  getProxy: (): Promise<DesktopProxyStatus | null> => ipcRenderer.invoke("desktop-tabs-proxy", "get"),
  setProxy: (settings: DesktopProxySettings): Promise<DesktopProxyResult | null> =>
    ipcRenderer.invoke("desktop-tabs-proxy", "set", settings),
  restart: () => ipcRenderer.invoke("desktop-tabs-proxy", "restart"),
  openCode: () => ipcRenderer.invoke("desktop-tabs-settings", "opencode"),
  close: () => ipcRenderer.invoke("desktop-tabs-settings", "close"),
})
