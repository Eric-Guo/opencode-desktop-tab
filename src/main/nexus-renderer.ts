import { net, session, View, WebContentsView } from "electron"
import { join } from "node:path"
import type { DesktopWindowHost } from "@opencode/desktop/extension"
import type { createDesktopBridge } from "@opencode/nexus-ui/desktop"
import type { RendererDesktopTab } from "./desktop-tabs"
import { nativeConfiguration } from "./nexus-native"
import { createNexusBrowser } from "./nexus-browser"
import type { ServiceConnection } from "@opencode/nexus-ui/desktop"

const partition = "persist:desktop-tab-nexus-ui"
const origin = "oc://renderer"
const leases = new Set<number>()
const resource: { bridge?: ReturnType<typeof createDesktopBridge> } = {}

export function createNexusRenderer(
  host: DesktopWindowHost,
  tab: RendererDesktopTab,
  connection: () => Promise<ServiceConnection>,
) {
  const target = session.fromPartition(partition)
  const storage = host.storage
  if (!target.protocol.isProtocolHandled("oc")) {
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
        resource.bridge ??= (async () => {
          const { createDesktopBridge } = await import("@opencode/nexus-ui/desktop")

          return createDesktopBridge(() => nativeConfiguration(storage, connection))
        })()

        return await (
          await resource.bridge
        )(request)
      } catch {
        return Response.json({ error: "Could not reach the local Nexus bridge." }, { status: 503 })
      }
    })
  }

  const url = `${origin}/${tab.html}`
  const view = new WebContentsView({
    webPreferences: {
      partition,
      preload: join(host.preloadRoot, "nexus-browser.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  const contents = view.webContents
  const root = new View()
  root.addChildView(view)
  const browser = createNexusBrowser(host, view, root, connection)
  const id = contents.id
  leases.add(id)
  contents.once("destroyed", () => {
    browser.close()
    leases.delete(id)
    if (leases.size) return
    target.protocol.unhandle("oc")
    const pending = resource.bridge
    delete resource.bridge
    void pending?.then((bridge) => bridge.dispose()).catch((error) => host.log("Nexus bridge disposal failed", error))
  })
  host.trackContents(contents)
  contents.setWindowOpenHandler(({ url }) => {
    host.openExternal(url)
    return { action: "deny" }
  })
  contents.on("will-navigate", (event, destination) => {
    if (destination === url) return
    event.preventDefault()
    host.openExternal(destination)
  })
  void Promise.resolve(host.prepareNetwork?.(contents))
    .then(() => {
      if (!contents.isDestroyed()) return contents.loadURL(url)
    })
    .catch((error) => host.log("Nexus renderer load failed", error))
  return { view, root, browser, url }
}
