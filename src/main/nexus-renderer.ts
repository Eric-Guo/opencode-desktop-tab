import { net, session, WebContentsView } from "electron"
import type { DesktopWindowHost } from "@opencode/desktop/extension"
import type { createDesktopBridge } from "@opencode/nexus-ui/desktop"
import type { RendererDesktopTab } from "./desktop-tabs"
import { nativeConfiguration } from "./nexus-native"
import type { ServiceConnection } from "@opencode/nexus-ui/desktop"
import { nexusConfiguration } from "./nexus-settings"

const partition = "persist:desktop-tab-nexus-ui"
const origin = "oc://renderer"

export function createNexusRenderer(
  host: DesktopWindowHost,
  tab: RendererDesktopTab,
  connection: () => Promise<ServiceConnection>,
) {
  const target = session.fromPartition(partition)
  if (!target.protocol.isProtocolHandled("oc")) {
    let bridge: ReturnType<typeof createDesktopBridge> | undefined
    target.protocol.handle("oc", async (request) => {
      const url = new URL(request.url)
      if (url.host !== "renderer") return new Response(null, { status: 404 })

      // The host's default session already serves the shared renderer assets.
      if (!url.pathname.startsWith("/api/7777/")) return net.fetch(request)

      const source = request.headers.get("origin")
      if ((source && source !== origin) || request.headers.get("sec-fetch-site") === "cross-site") {
        return new Response(null, { status: 403 })
      }

      try {
        bridge ??= (async () => {
          const { createDesktopBridge } = await import("@opencode/nexus-ui/desktop")

          return createDesktopBridge(
            () => nativeConfiguration(host.storage, connection) ?? nexusConfiguration(host.storage),
          )
        })()

        return await (
          await bridge
        )(request)
      } catch {
        return Response.json({ error: "Could not reach the local Nexus bridge." }, { status: 503 })
      }
    })
  }

  const url = `${origin}/${tab.html}`
  const view = new WebContentsView({
    webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  host.trackContents(view.webContents)
  view.webContents.setWindowOpenHandler(({ url }) => {
    host.openExternal(url)
    return { action: "deny" }
  })
  view.webContents.on("will-navigate", (event, destination) => {
    if (destination === url) return
    event.preventDefault()
    host.openExternal(destination)
  })
  void Promise.resolve(host.prepareNetwork?.(view.webContents))
    .then(() => {
      if (!view.webContents.isDestroyed()) return view.webContents.loadURL(url)
    })
    .catch((error) => host.log("Nexus renderer load failed", error))
  return view
}
