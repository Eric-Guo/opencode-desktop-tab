import contextMenu from "electron-context-menu"
import { railCopy } from "../shared/copy"
import { app, net, View } from "electron"
import type { WebContents, WebContentsView } from "electron"
import type {
  DesktopExtension,
  DesktopExtensionServices,
  DesktopPanelPresentation,
  DesktopWindowHost,
} from "@opencode/desktop/extension"
import { loadDesktopTabs } from "./desktop-tabs"
import type { DesktopTabInitialization } from "./desktop-tabs"
import { createSite } from "./site"
import { trackPageLoad } from "./page-load"
import type { InitialPage } from "./page-load"
import { loadSsoBearerApiKey, getCybrosCurrentUser, signInToThapeSso } from "./thape-sso"
import { createTabController } from "./tabs"
import { disposeAll } from "./dispose"
import { configureEnvironment } from "./environment"
import { localRendererOptions } from "./local-renderer"
import { hasNativePairing } from "./nexus-native"
import { createNexusRenderer } from "./nexus-renderer"
import definition from "../shared/plugin"
import { channels, type RailMessage, type RailNavigation } from "../shared/api"
import { createNativeIpc } from "./ipc"

function createExtension() {
  let services: DesktopExtensionServices | undefined
  const refresh = new Set<(paired?: boolean) => void>()
  let tabs: ReturnType<typeof loadDesktopTabs> = []
  let configDirectory: string | undefined

  let account: Parameters<NonNullable<DesktopExtension["initialize"]>>[0]
  const native = createNativeIpc({
    ssoBearerKey: () => account ? undefined : process.env.THAPE_SSO_BEARER_API_KEY,
    accountUser,
    siteUser: currentUser,
    async signIn(credentials) {
      if (account) throw new Error("Use the managed desktop account dialog")
      process.env.THAPE_SSO_BEARER_API_KEY = await signInToThapeSso(app.getPath("userData"), credentials, (url, init) =>
        net.fetch(url, init),
      )
      refresh.forEach((send) => send())
    },
  })

  const extension: DesktopExtension = {
    apiVersion: 1,
    environment(host) {
      configDirectory = configureEnvironment(host.resourcesPath, app.isPackaged, process.env)
    },
    async initialize(managed) {
      tabs = loadDesktopTabs(configDirectory)
      account = managed
      if (account) return
      const key = await loadSsoBearerApiKey(app.getPath("userData"), process.env.THAPE_SSO_BEARER_API_KEY)
      if (key) process.env.THAPE_SSO_BEARER_API_KEY = key
    },
    // The next launch must start a service with the credentials saved by account sign-in.
    beforeQuit: (host) => host.stopService(),
    serviceCors: () => [
      ...new Set(tabs.flatMap((tab) => (tab.type === "web" && tab.localServer ? [new URL(tab.url).origin] : []))),
    ],
    rendererData: native.rendererData,
    request: native.request,
    createWindow,
    plugins(host) {
      return [
        {
          ...definition,
          id: "sigmaagents",
          async mainEntry() {
            const { setup } = await import("./settings-plugin")

            return { default: (ctx) => setup(ctx, host, (paired) => refresh.forEach((send) => send(paired))) }
          },
        },
      ]
    },
    ipc(host) {
      services = host
      return native.handlers(host)
    },
  }

  function createWindow(host: DesktopWindowHost) {
    let paired = tabs.some((tab) => tab.type === "local" && tab.localNexus) && hasNativePairing(host.storage)
    let lastNavigation: RailNavigation | undefined
    const win = host.window
    if (!host.createPanel) throw new Error("Desktop host does not support extension panels")

    const bar = host.createPanel({ id: "desktop-tabs", html: "desktop-tab/tabbar.html", preload: "tabbar" })
    win.contentView.addChildView(bar)
    const primary = host.createRenderer({ id: "opencode", html: "index.html" })
    const initial = tabs.find((tab) => tab.id === "opencode")
    native.register(primary.webContents, { role: "renderer", initialization: initialization(initial) })

    // WebContentsView keeps its own page above child views; embeds must be siblings of the renderer.
    const content = new View()
    content.addChildView(primary)
    win.contentView.addChildView(content)
    const namespace = `opencode.desktop-tabs.${host.id.replace(/[^a-zA-Z0-9._-]/g, "-")}.dat`

    function tabHandle(
      view: WebContentsView,
      options?: { root?: View; browser?: ReturnType<typeof createNexusRenderer>["browser"]; initial?: InitialPage },
    ) {
      const root = options?.root ?? view
      const browser = options?.browser
      const contents = view.webContents
      const navigationChanged = () => sendNavigation(contents)
      const pageLoad = trackPageLoad(contents, navigationChanged, options?.initial)
      const stopContextMenu = configureContextMenu(view, host)
      contents.on("did-navigate", navigationChanged)
      contents.on("did-navigate-in-page", navigationChanged)

      return {
        root,
        webContents: contents,
        pageLoad,
        setVisible(visible: boolean) {
          root.setVisible(visible)
          if (root !== view) view.setVisible(visible)
          browser?.visible(visible)
        },
        setBounds(bounds: Electron.Rectangle) {
          root.setBounds(bounds)
          if (root !== view) view.setBounds({ ...bounds, x: 0, y: 0 })
        },
        release() {
          disposeAll([
            pageLoad.dispose,
            stopContextMenu,
            () => contents.off("did-navigate", navigationChanged),
            () => contents.off("did-navigate-in-page", navigationChanged),
            () => {
              if (!win.isDestroyed()) win.contentView.removeChildView(root)
            },
            () => browser?.close(),
            () => {
              if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
            },
          ])
        },
      }
    }

    const primaryTab = tabHandle(primary, { root: content })
    const controller = createTabController(tabs, {
      primary: primaryTab,
      create(tab) {
        switch (tab.type) {
          case "primary":
            return primaryTab
          case "local": {
            if (tab.localNexus === true) {
              const nexus = createNexusRenderer(host, tab, async () => {
                if (host.connection) return host.connection()
                if (!services) throw new Error("The OpenCode service is unavailable.")
                return services.connection()
              })
              native.register(nexus.view.webContents, { role: "nexus", nexus })
              return tabHandle(nexus.view, nexus)
            }

            const view = host.createRenderer(localRendererOptions(tab, process.env))
            native.register(view.webContents, { role: "renderer", initialization: initialization(tab) })
            return tabHandle(view)
          }
          case "web": {
            const site = createSite(
              host,
              tab,
              host.storage.get(namespace, tab.id),
              (url) => host.storage.set(namespace, tab.id, url),
              (contents) => native.register(contents, { role: "site", tab, initialization: initialization(tab) }),
            )
            return tabHandle(site.view, site)
          }
        }
      },
      attach: (tab) => win.contentView.addChildView(tab.root),
      release: (tab) => tab.release(),
      changed(tab) {
        host.setControlColor(tab.systemControlColor)
        win.contentView.addChildView(bar)
        layout()
        sendNavigation()
        controller.active().webContents.focus()
      },
    })
    const navigation = () => controller.active().webContents.navigationHistory
    function readNavigation(source?: WebContents): RailNavigation | undefined {
      if (bar.webContents.isDestroyed()) return
      const active = controller.id()
      if (!active) return

      const view = controller.active()
      if (source && source !== view.webContents) return

      const history = view.webContents.navigationHistory
      return {
        active,
        navigation: {
          load: view.pageLoad.phase(),
          canGoBack: history.canGoBack(),
          canGoForward: history.canGoForward(),
        },
      }
    }
    function sendNavigation(source?: WebContents) {
      const state = readNavigation(source)
      if (!state) return
      if (
        state.active === lastNavigation?.active &&
        state.navigation.load === lastNavigation.navigation.load &&
        state.navigation.canGoBack === lastNavigation.navigation.canGoBack &&
        state.navigation.canGoForward === lastNavigation.navigation.canGoForward
      )
        return

      lastNavigation = state
      bar.webContents.send(channels.railState, { type: "navigation", state } satisfies RailMessage)
    }
    function sendTabs() {
      const state = readNavigation()
      if (!state) return

      lastNavigation = state
      bar.webContents.send(channels.railState, {
        type: "tabs",
        state: {
          ...state,
          tabs: tabs.map((tab) => ({
            id: tab.id,
            title: tab.title,
            label: tab.label,
            skipDisplay: tab.skipDisplay || (tab.type === "local" && tab.localNexus === true && !paired),
          })),
          ssoConfigured: !!account || Boolean(process.env.THAPE_SSO_BEARER_API_KEY?.trim()),
        },
      } satisfies RailMessage)
    }
    function sendPresentation(presentation: DesktopPanelPresentation) {
      if (bar.webContents.isDestroyed()) return

      bar.webContents.send(channels.railState, { type: "presentation", presentation } satisfies RailMessage)
    }
    function layout() {
      if (win.isDestroyed()) return
      const bounds = win.getContentBounds()
      const width = Math.min(80, bounds.width)
      bar.setBounds({ x: 0, y: 0, width, height: bounds.height })
      const area = { x: width, y: 0, width: Math.max(0, bounds.width - width), height: bounds.height }
      controller.views().forEach((tab) => tab.setBounds(area))
    }
    native.register(bar.webContents, {
      role: "bar",
      request(request) {
        const action = request.action
        if (action === "subscribe") {
          sendTabs()
          const presentation = host.presentation?.get()
          if (presentation) sendPresentation(presentation)
          return
        }
        if (request.action === "select") return controller.select(request.value)
        if (action === "back" && navigation().canGoBack()) return navigation().goBack()
        if (action === "forward" && navigation().canGoForward()) return navigation().goForward()
        if (action === "reload") return controller.active().pageLoad.reload()
        if (action === "settings" || action === "login") {
          controller.select("opencode")
          host.command(action === "settings" ? "settings.open" : "sso.login")
        }
        if (action === "help")
          host.openExternal("https://plm.thape.com.cn/projects/opencode/wiki/01-shi-yong-shuo-ming")
      },
    })
    const stopPresentation = host.presentation?.subscribe(sendPresentation)
    const refreshWindow = (value?: boolean) => {
      if (value !== undefined) paired = value
      sendTabs()
    }
    refresh.add(refreshWindow)
    win.on("resize", layout)
    controller.select("opencode")
    return {
      primary: primary.webContents,
      contentView: content,
      active: () => controller.active().webContents,
      forget: () => host.storage.clear(namespace),
      dispose() {
        try {
          disposeAll([
            () => stopPresentation?.(),
            () => refresh.delete(refreshWindow),
            () => win.off("resize", layout),
            controller.dispose,
            () => {
              if (!bar.webContents.isDestroyed()) bar.webContents.close({ waitForBeforeUnload: false })
            },
          ])
        } catch (error) {
          host.log("Could not finish desktop tab window cleanup", error)
        }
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

  function accountUser() {
    return account || process.env.THAPE_SSO_BEARER_API_KEY ? currentUser() : null
  }

  function currentUser() {
    if (account) return Promise.resolve(account())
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
    return contextMenu({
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

        return [{ label: railCopy.debug, click: () => view.webContents.openDevTools() }]
      },
    })
  }

  return extension
}

export default createExtension()
