import { contextBridge, ipcRenderer } from "electron"
import { channels, type AccountAPI } from "../shared/api"

contextBridge.exposeInMainWorld("desktopTabAccount", {
  signIn: (credentials) => ipcRenderer.invoke(channels.account, "sign-in", credentials),
  currentUser: () => ipcRenderer.invoke(channels.account, "current-user"),
} satisfies AccountAPI)
