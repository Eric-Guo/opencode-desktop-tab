import { contextBridge, ipcRenderer } from "electron"
import { copy } from "../shared/copy"
import type { TabRequest } from "../shared/schema"
import { channels, type RailAPI, type TabsState } from "../shared/api"

const request = (input: TabRequest) =>
  ipcRenderer.invoke(channels.railRequest, input.action, input.action === "select" ? input.value : undefined)
contextBridge.exposeInMainWorld("desktopTabs", {
  platform: process.platform,
  copy,
  select: (id: string) => request({ action: "select", value: id }),
  back: () => request({ action: "back" }),
  forward: () => request({ action: "forward" }),
  reload: () => request({ action: "reload" }),
  action: (action) => request({ action }),
  subscribe(callback: (state: TabsState) => void) {
    const handler = (_event: Electron.IpcRendererEvent, state: TabsState) => callback(state)
    ipcRenderer.on(channels.railState, handler)
    void request({ action: "subscribe" })
    return () => ipcRenderer.removeListener(channels.railState, handler)
  },
} satisfies RailAPI)
