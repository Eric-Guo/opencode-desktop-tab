import contextMenu from "electron-context-menu"
import { copy } from "../shared/copy"
import { app, net, View } from "electron"
import type { WebContents, WebContentsView, IpcMainInvokeEvent } from "electron"
import type { DesktopExtension, DesktopWindowHost } from "@opencode/desktop/extension"
import { loadDesktopTabs } from "./desktop-tabs"
import type { DesktopTabInitialization, ExternalDesktopTab } from "./desktop-tabs"
import { createSite } from "./site"
import { trackPageLoad } from "./page-load"
import { loadSsoBearerApiKey, getCybrosCurrentUser, signInToThapeSso } from "./thape-sso"
import { createTabController } from "./tabs"
import { configureEnvironment } from "./environment"
import { localRendererOptions } from "./local-renderer"
import { createNexusRenderer } from "./nexus-renderer"
import type { DesktopExtensionServices } from "@opencode/desktop/extension"
import { Option, Schema } from "effect"
import { BrowserPaneAction, BrowserPaneBounds } from "@opencode/nexus-ui/browser-pane"
import definition from "../shared/plugin"
import { Credentials, TabRequest } from "../shared/schema"
import type { TabsState } from "../shared/schema"

function createExtension() {
  const clients = new Map<
    number,
    {
      contents: WebContents
      role: "bar" | "renderer" | "site" | "nexus"
      tab?: ExternalDesktopTab
      initialization?: DesktopTabInitialization
      request?: (request: TabRequest) => void
      nexus?: ReturnType<typeof createNexusRenderer>
    }
  >()
  let services: DesktopExtensionServices | undefined
  const refresh = new Set<() => void>()
  let tabs: ReturnType<typeof loadDesktopTabs> = []
  let configDirectory: string | undefined

  function register(contents: WebContents, client: Omit<NonNullable<ReturnType<typeof clients.get>>, "contents">) {
    clients.set(contents.id, { contents, ...client })
    contents.once("destroyed", () => clients.delete(contents.id))
  }

  const extension: DesktopExtension = {
    apiVersion: 1,
    environment(host) {
      configDirectory = configureEnvironment(host.resourcesPath, app.isPackaged, process.env)
    },
    async initialize() {
      tabs = loadDesktopTabs(configDirectory)
      const key = await loadSsoBearerApiKey(app.getPath("userData"), process.env.THAPE_SSO_BEARER_API_KEY)
      if (key) process.env.THAPE_SSO_BEARER_API_KEY = key
    },
    // The next launch must start a service with the credentials saved by account sign-in.
    beforeQuit: (host) => host.stopService(),
    serviceCors: () => [
      ...new Set(tabs.flatMap((tab) => (tab.type === "web" && tab.localServer ? [new URL(tab.url).origin] : []))),
    ],
    rendererData(contents) {
      return {
        ...clients.get(contents.id)?.initialization,
        ...(process.env.THAPE_SSO_BEARER_API_KEY ? { ssoJwtSecretKey: process.env.THAPE_SSO_BEARER_API_KEY } : {}),
      }
    },
    async request(contents, method) {
      if (clients.get(contents.id)?.role !== "renderer") throw new Error("Invalid account sender")
      if (method !== "account.current-user") throw new Error("Unknown extension request")
      return process.env.THAPE_SSO_BEARER_API_KEY ? currentUser() : null
    },
    createWindow,
    plugins(host) {
      return [
        {
          ...definition,
          id: "sigmaagents",
          async mainEntry() {
            const { setup } = await import("./settings-plugin")

            return { default: (ctx) => setup(ctx, host, () => refresh.forEach((send) => send())) }
          },
        },
      ]
    },
    ipc(host) {
      services = host
      return {
        "desktop-tabs-request": (event, action, value) => {
          const client = requireClient(event, "bar")
          return client.request?.(Schema.decodeUnknownSync(TabRequest)({ action, value }))
        },
        "desktop-tabs-account": async (event, action, value) => {
          requireClient(event, "renderer")
          if (action === "current-user") return process.env.THAPE_SSO_BEARER_API_KEY ? currentUser() : null
          const credentials = Schema.decodeUnknownOption(Credentials)(value)

          if (action !== "sign-in" || Option.isNone(credentials)) throw new Error("Invalid account request")
          process.env.THAPE_SSO_BEARER_API_KEY = await signInToThapeSso(
            app.getPath("userData"),
            credentials.value,
            (url, init) => net.fetch(url, init),
          )
          refresh.forEach((send) => send())
        },
        // Compatibility for existing sites: only the registered top-level configured origin may call these.
        "await-initialization": async (event) => {
          const client = requireClient(event, "site")
          const connection = await host.connection()
          requireClient(event, "site")
          return {
            url: connection.url,
            ...(client.tab?.localServer ? { password: connection.password } : {}),
            ...extension.rendererData?.(event.sender),
          }
        },
        "get-cybros-current-user": (event) => {
          requireClient(event, "site")
          return currentUser()
        },
        "nexus-browser-refresh": (event) => requireBrowser(event).refresh(),
        "nexus-browser-layout": (event, bounds) =>
          requireBrowser(event).layout(Schema.decodeUnknownSync(BrowserPaneBounds)(bounds)),
        "nexus-browser-command": (event, action) =>
          requireBrowser(event).command(Schema.decodeUnknownSync(BrowserPaneAction)(action)),
      }
    },
  }

  function createWindow(host: DesktopWindowHost) {
    const win = host.window
    if (!host.createPanel) throw new Error("Desktop host does not support extension panels")

    const bar = host.createPanel({ id: "desktop-tabs", html: "desktop-tab/tabbar.html", preload: "tabbar" })
    win.contentView.addChildView(bar)
    const primary = host.createRenderer({ id: "opencode", html: "index.html" })
    const initial = tabs.find((tab) => tab.id === "opencode")
    register(primary.webContents, { role: "renderer", initialization: initialization(initial) })

    // WebContentsView keeps its own page above child views; embeds must be siblings of the renderer.
    const content = new View()
    content.addChildView(primary)
    win.contentView.addChildView(content)
    configureContextMenu(primary, host)
    const namespace = `opencode.desktop-tabs.${host.id.replace(/[^a-zA-Z0-9._-]/g, "-")}.dat`
    const pageLoads = new Map<number, ReturnType<typeof trackPageLoad>>()
    let nexus: ReturnType<typeof createNexusRenderer> | undefined

    pageLoads.set(primary.webContents.id, trackPageLoad(primary.webContents, sendState))
    const controller = createTabController(tabs, {
      primary,
      create(tab) {
        switch (tab.type) {
          case "primary":
            return primary
          case "local": {
            if (tab.localNexus === true) {
              nexus = createNexusRenderer(host, tab, async () => {
                if (host.connection) return host.connection()
                if (!services) throw new Error("The OpenCode service is unavailable.")
                return services.connection()
              })
              register(nexus.view.webContents, { role: "nexus", nexus })
              return nexus.view
            }

            const view = host.createRenderer(localRendererOptions(tab, process.env))
            register(view.webContents, { role: "renderer", initialization: initialization(tab) })
            return view
          }
          case "web":
            return createSite(
              host,
              tab,
              host.storage.get(namespace, tab.id),
              (url) => host.storage.set(namespace, tab.id, url),
              (contents) => register(contents, { role: "site", tab, initialization: initialization(tab) }),
            )
        }
      },
      attach(view) {
        pageLoads.set(view.webContents.id, trackPageLoad(view.webContents, sendState))
        configureContextMenu(view, host)
        host.window.contentView.addChildView(nexus?.view === view ? nexus.root : view)
        view.webContents.on("did-navigate", sendState)
        view.webContents.on("did-navigate-in-page", sendState)
      },
      release(view) {
        pageLoads.delete(view.webContents.id)
        const browser = nexus?.view === view ? nexus : undefined

        if (!host.window.isDestroyed())
          host.window.contentView.removeChildView(view === primary ? content : (browser?.root ?? view))
        if (browser) {
          browser.browser.close()
          nexus = undefined
        }
        if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false })
      },
      changed(tab) {
        content.setVisible(tab.id === "opencode")
        const showBrowser = tab.type === "local" && tab.localNexus === true

        nexus?.root.setVisible(showBrowser)
        host.setControlColor(tab.systemControlColor)
        win.contentView.addChildView(bar)
        layout()
        nexus?.browser.visible(showBrowser)
        sendState()
        controller.active().webContents.focus()
      },
    })
    const navigation = () => controller.active().webContents.navigationHistory
    function sendState() {
      if (bar.webContents.isDestroyed()) return
      bar.webContents.send("desktop-tabs-state", {
        active: controller.id() ?? "opencode",
        presentation: host.presentation?.get(),
        tabs: tabs.map((tab) => ({
          id: tab.id,
          title: tab.title,
          label: tab.label,
          skipDisplay:
            tab.skipDisplay ||
            (tab.type === "local" && tab.localNexus === true && !host.storage.get("plugin.sigmaagents", "nexus-native")),
        })),
        ssoConfigured: Boolean(process.env.THAPE_SSO_BEARER_API_KEY?.trim()),
        navigation: {
          load: pageLoads.get(controller.active().webContents.id)?.() ?? "ready",
          canGoBack: navigation().canGoBack(),
          canGoForward: navigation().canGoForward(),
        },
      } satisfies TabsState)
    }
    function layout() {
      if (win.isDestroyed()) return
      const bounds = win.getContentBounds()
      const width = Math.min(80, bounds.width)
      bar.setBounds({ x: 0, y: 0, width, height: bounds.height })
      content.setBounds({ x: width, y: 0, width: Math.max(0, bounds.width - width), height: bounds.height })
      nexus?.root.setBounds({ x: width, y: 0, width: Math.max(0, bounds.width - width), height: bounds.height })
      controller.views().forEach((view) =>
        view.setBounds({
          x: view === primary || view === nexus?.view ? 0 : width,
          y: 0,
          width: Math.max(0, bounds.width - width),
          height: bounds.height,
        }),
      )
    }
    register(bar.webContents, {
      role: "bar",
      request(request) {
        const action = request.action
        if (action === "subscribe") return sendState()
        if (request.action === "select") return controller.select(request.value)
        if (action === "back" && navigation().canGoBack()) return navigation().goBack()
        if (action === "forward" && navigation().canGoForward()) return navigation().goForward()
        if (action === "reload") return controller.active().webContents.reload()
        if (action === "settings" || action === "login") {
          controller.select("opencode")
          host.command(action === "settings" ? "sigmaagents.settings" : "sso.login")
        }
        if (action === "help")
          host.openExternal("https://plm.thape.com.cn/projects/opencode/wiki/01-shi-yong-shuo-ming")
      },
    })
    const stopPresentation = host.presentation?.subscribe(sendState)
    refresh.add(sendState)
    primary.webContents.on("did-navigate", sendState)
    primary.webContents.on("did-navigate-in-page", sendState)
    win.on("resize", layout)
    controller.select("opencode")
    return {
      primary: primary.webContents,
      contentView: content,
      active: () => controller.active().webContents,
      forget: () => host.storage.clear(namespace),
      dispose() {
        stopPresentation?.()
        refresh.delete(sendState)
        win.off("resize", layout)
        controller.dispose()
        if (!bar.webContents.isDestroyed()) bar.webContents.close({ waitForBeforeUnload: false })
      },
    }
  }

  function initialization(tab?: DesktopTabInitialization) {
    return {
      ...(tab?.localAgent === undefined ? {} : { localAgent: tab.localAgent }),
      ...(tab?.welcomeText === undefined ? {} : { welcomeText: tab.welcomeText }),
      ...(tab?.suggestedQuestions === undefined ? {} : { suggestedQuestions: tab.suggestedQuestions }),
      ...(tab?.storageKeys === undefined ? {} : { storageKeys: tab.storageKeys }),
    }
  }

  function requireClient(event: IpcMainInvokeEvent, role: "bar" | "renderer" | "site" | "nexus") {
    const client = clients.get(event.sender.id)
    if (!client || client.role !== role || event.senderFrame !== event.sender.mainFrame)
      throw new Error("Invalid desktop tab sender")
    if (role === "site" && (!client.tab || new URL(event.senderFrame.url).origin !== new URL(client.tab.url).origin))
      throw new Error("Invalid desktop tab origin")
    return client
  }

  function requireBrowser(event: IpcMainInvokeEvent) {
    const { nexus } = requireClient(event, "nexus")
    const sender = new URL(event.senderFrame?.url ?? "about:blank")

    sender.hash = ""
    if (!nexus || sender.href !== nexus.url) throw new Error("Invalid Nexus Browser origin")
    return nexus.browser
  }

  function currentUser() {
    return getCybrosCurrentUser(
      app.getPath("userData"),
      process.env.THAPE_SSO_BEARER_API_KEY,
      () => {
        delete process.env.THAPE_SSO_BEARER_API_KEY
        refresh.forEach((send) => send())
      },
      (url, init) => net.fetch(url, init),
    )
  }

  function configureContextMenu(view: WebContentsView, host: DesktopWindowHost) {
    contextMenu({
      window: view,
      showSaveImageAs: true,
      showLookUpSelection: false,
      showSearchWithGoogle: false,
      append: (actions, parameters) => {
        actions.saveImageAs({}).click = () => {
          if (host.saveImageAs) return host.saveImageAs(view.webContents, parameters.srcURL, parameters)

          // Older API 1 hosts lack the inline-image writer. Still avoid electron-dl's null-owner crash.
          view.webContents.downloadURL(parameters.srcURL)
        }

        return [{ label: copy.debug, click: () => view.webContents.openDevTools() }]
      },
    })
  }

  return extension
}

export default createExtension()
