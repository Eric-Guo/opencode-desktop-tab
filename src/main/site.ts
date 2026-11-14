import { WebContentsView } from "electron"
import type { WebContents } from "electron"
import { join } from "node:path"
import type { DesktopWindowHost } from "@opencode/desktop/extension"
import type { ExternalDesktopTab } from "./desktop-tabs"
import {
  createExternalTabNavigationHandler,
  isExternalTabPermissionAllowed,
  isExternalTabURL,
} from "./external-tab-policy"
import { restoreSession, setSitePermissions } from "./sessions"

export function createSite(
  host: DesktopWindowHost,
  tab: ExternalDesktopTab,
  saved: string | null,
  save: (url: string) => void,
  register: (contents: WebContents) => void,
) {
  const view = new WebContentsView({
    webPreferences: {
      partition: tab.partition,
      preload: join(host.preloadRoot, "external-tab.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  const contents = view.webContents
  register(contents)
  host.trackContents(contents)
  view.setBackgroundColor("#ffffff")
  setSitePermissions(contents, (permission, url) => isExternalTabPermissionAllowed(tab, permission, url))
  contents.setWindowOpenHandler(({ url }) => {
    host.openExternal(url)
    return { action: "deny" }
  })
  const navigate = createExternalTabNavigationHandler(tab, host.openExternal)
  contents.on("will-navigate", navigate)
  contents.on("will-redirect", navigate)
  contents.on("did-navigate", (_event, url) => {
    if (isExternalTabURL(tab, url)) save(url)
  })
  contents.on("did-navigate-in-page", (_event, url, main) => {
    if (main && isExternalTabURL(tab, url)) save(url)
  })
  void restoreSession(contents, tab.partition, host.storage, host.log)
    .then(async () => {
      if (contents.isDestroyed()) return
      await host.prepareNetwork?.(contents)

      if (!contents.isDestroyed()) return contents.loadURL(saved && isExternalTabURL(tab, saved) ? saved : tab.url)
    })
    .catch((error) => {
      if (!contents.isDestroyed()) host.log("external tab load failed", error)
    })
  return view
}
