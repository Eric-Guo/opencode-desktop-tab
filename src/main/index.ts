import contextMenu from "electron-context-menu"
import { copy, settingsLocale } from "../shared/copy"
import { app, net, View, WebContentsView } from "electron"
import type { WebContents, IpcMainInvokeEvent } from "electron"
import { join } from "node:path"
import type { DesktopExtension, DesktopWindowHost } from "@opencode/desktop/extension"
import { loadDesktopTabs } from "./desktop-tabs"
import type { DesktopTabInitialization, ExternalDesktopTab } from "./desktop-tabs"
import {
  createExternalTabNavigationHandler,
  isExternalTabPermissionAllowed,
  isExternalTabURL,
} from "./external-tab-policy"
import { restoreSession, setSitePermissions } from "./sessions"
import { loadSsoBearerApiKey, getCybrosCurrentUser, signInToThapeSso } from "./thape-sso"
import { createTabController } from "./tabs"
import { configureEnvironment } from "./environment"
import { localRendererOptions } from "./local-renderer"
import { searchSettings } from "./settings"

const clients = new Map<
  number,
  {
    contents: WebContents
    role: "bar" | "renderer" | "site" | "settings"
    url?: string
    tab?: ExternalDesktopTab
    initialization?: DesktopTabInitialization
    request?: (action: string, value?: unknown) => void
    locale?: () => string
  }
>()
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
    if (clients.get(contents.id)?.role === "settings") return {}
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
  createWindow: createWindow,
  ipc(host) {
    return {
      "desktop-tabs-proxy": async (event, action, value) => {
        requireClient(event, "settings")

        if (action !== "get" && action !== "set" && action !== "restart") throw new Error("Invalid proxy action")
        if (!host.proxy) return null
        if (action === "restart") return host.proxy.restart()
        const result = action === "get" ? await host.proxy.get() : await host.proxy.set(value)
        requireClient(event, "settings")

        return result
      },
      "desktop-tabs-settings": async (event, provider) => {
        const client = requireClient(event, "settings")
        if (provider === "locale") return client.locale?.()
        if (provider === "opencode") return client.request?.("opencode")
        if (provider === "close") return client.request?.("close")
        if (provider !== undefined && typeof provider !== "string") throw new Error("Invalid search provider")
        const connection = await host.connection()
        requireClient(event, "settings")
        const settings = await searchSettings(connection, app.getPath("home"), provider)
        requireClient(event, "settings")
        return settings
      },
      "desktop-tabs-request": (event, action, value) => {
        const client = requireClient(event, "bar")
        if (typeof action !== "string") throw new Error("Invalid tab action")
        return client.request?.(action, value)
      },
      "desktop-tabs-account": async (event, action, value) => {
        requireClient(event, "renderer")
        if (action === "current-user") return process.env.THAPE_SSO_BEARER_API_KEY ? currentUser() : null
        if (action !== "sign-in" || !isCredentials(value)) throw new Error("Invalid account request")
        process.env.THAPE_SSO_BEARER_API_KEY = await signInToThapeSso(app.getPath("userData"), value, (url, init) =>
          net.fetch(url, init),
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
    }
  },
}
export default extension

function createWindow(host: DesktopWindowHost) {
  const win = host.window
  const bar = new WebContentsView({
    webPreferences: {
      preload: join(host.preloadRoot, "tabbar.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  host.trackContents(bar.webContents)
  bar.setBackgroundColor("#12121f")
  win.contentView.addChildView(bar)
  const primary = host.createRenderer({ id: "opencode", html: "index.html" })
  const initial = tabs.find((tab) => tab.id === "opencode")
  register(primary.webContents, { role: "renderer", initialization: initialization(initial) })
  // WebContentsView keeps its own page above child views; embeds must be siblings of the renderer.
  const content = new View()
  content.addChildView(primary)
  win.contentView.addChildView(content)
  configureContextMenu(primary, host)
  let panel: WebContentsView | undefined
  let settingsOpen = false
  const namespace = `opencode.desktop-tabs.${host.id.replace(/[^a-zA-Z0-9._-]/g, "-")}.dat`
  const controller = createTabController(tabs, {
    primary,
    create(tab) {
      switch (tab.type) {
        case "primary":
          return primary
        case "local": {
          const view = host.createRenderer(localRendererOptions(tab, process.env))
          register(view.webContents, { role: "renderer", initialization: initialization(tab) })
          return view
        }
        case "web":
          return createSite(host, tab, host.storage.get(namespace, tab.id), (url) =>
            host.storage.set(namespace, tab.id, url),
          )
      }
    },
    attach(view) {
      configureContextMenu(view, host)
      host.window.contentView.addChildView(view)
      view.webContents.on("did-navigate", sendState)
      view.webContents.on("did-navigate-in-page", sendState)
    },
    release(view) {
      if (!host.window.isDestroyed()) host.window.contentView.removeChildView(view === primary ? content : view)
      if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false })
    },
    changed(tab) {
      settingsOpen = false
      panel?.setVisible(false)
      content.setVisible(tab.id === "opencode")
      host.setControlColor(tab.systemControlColor)
      win.contentView.addChildView(bar)
      layout()
      sendState()
      controller.active().webContents.focus()
    },
  })
  const navigation = () => controller.active().webContents.navigationHistory
  function sendState() {
    if (bar.webContents.isDestroyed()) return
    bar.webContents.send("desktop-tabs-state", {
      active: settingsOpen ? "sigma-settings" : controller.id(),
      tabs: tabs.map((tab) => ({ id: tab.id, title: tab.title, label: tab.label, skipDisplay: tab.skipDisplay })),
      ssoConfigured: Boolean(process.env.THAPE_SSO_BEARER_API_KEY?.trim()),
      navigation: {
        canGoBack: !settingsOpen && navigation().canGoBack(),
        canGoForward: !settingsOpen && navigation().canGoForward(),
      },
    })
  }
  function layout() {
    if (win.isDestroyed()) return
    const bounds = win.getContentBounds()
    const width = Math.min(80, bounds.width)
    bar.setBounds({ x: 0, y: 0, width, height: bounds.height })
    content.setBounds({ x: width, y: 0, width: Math.max(0, bounds.width - width), height: bounds.height })
    panel?.setBounds({ x: width, y: 0, width: Math.max(0, bounds.width - width), height: bounds.height })
    controller.views().forEach((view) =>
      view.setBounds({
        x: view === primary ? 0 : width,
        y: 0,
        width: Math.max(0, bounds.width - width),
        height: bounds.height,
      }),
    )
  }
  register(bar.webContents, {
    role: "bar",
    request(action, value) {
      if (action === "subscribe") return sendState()
      if (action === "select" && typeof value === "string") return controller.select(value)
      if (action === "back" && navigation().canGoBack()) return navigation().goBack()
      if (action === "forward" && navigation().canGoForward()) return navigation().goForward()
      if (action === "reload")
        return (settingsOpen && panel ? panel.webContents : controller.active().webContents).reload()
      if (action === "settings" && host.createPanel) {
        controller.select("opencode")
        if (!panel) {
          panel = host.createPanel({ id: "sigma-settings", html: "desktop-tab/settings.html", preload: "settings" })
          const view = panel
          register(view.webContents, {
            role: "settings",
            locale: () =>
              settingsLocale(host.storage.get("opencode.global.dat", "language"), app.getPreferredSystemLanguages()),
            request(action) {
              settingsOpen = false
              view.setVisible(false)
              if (action === "opencode") controller.select("opencode")
              content.setVisible(controller.id() === "opencode")
              controller.active().setVisible(true)
              sendState()
              controller.active().webContents.focus()
              if (action === "opencode") host.command("settings.open")
            },
          })
          view.webContents.once("did-navigate", (_event, url) => {
            const client = clients.get(view.webContents.id)
            if (client) client.url = url
          })
          view.webContents.on("will-navigate", (event, url) => {
            if (clients.get(view.webContents.id)?.url === url) return
            event.preventDefault()
          })
          view.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
          win.contentView.addChildView(view)
        }
        settingsOpen = true
        content.setVisible(false)
        controller.views().forEach((view) => view.setVisible(false))
        panel.setVisible(true)
        host.setControlColor()
        win.contentView.addChildView(bar)
        layout()
        sendState()
        panel.webContents.focus()
        return
      }
      if (action === "settings" || action === "login") {
        controller.select("opencode")
        host.command(action === "settings" ? "settings.open" : "sso.login")
      }
      if (action === "help") host.openExternal("https://plm.thape.com.cn/projects/opencode/wiki/01-shi-yong-shuo-ming")
    },
  })
  refresh.add(sendState)
  primary.webContents.on("did-navigate", sendState)
  primary.webContents.on("did-navigate-in-page", sendState)
  win.on("resize", layout)
  controller.select("opencode")
  void host.load(bar.webContents, "desktop-tab/tabbar.html").catch((error) => host.log("tab bar load failed", error))
  return {
    primary: primary.webContents,
    contentView: content,
    active: () => (settingsOpen && panel ? panel.webContents : controller.active().webContents),
    forget: () => host.storage.clear(namespace),
    dispose() {
      refresh.delete(sendState)
      win.off("resize", layout)
      controller.dispose()
      if (panel && !panel.webContents.isDestroyed()) panel.webContents.close({ waitForBeforeUnload: false })
      if (!bar.webContents.isDestroyed()) bar.webContents.close({ waitForBeforeUnload: false })
    },
  }
}

function createSite(
  host: DesktopWindowHost,
  tab: ExternalDesktopTab,
  saved: string | null,
  save: (url: string) => void,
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
  register(view.webContents, { role: "site", tab, initialization: initialization(tab) })
  host.trackContents(view.webContents)
  view.setBackgroundColor("#ffffff")
  setSitePermissions(view.webContents, (permission, url) => isExternalTabPermissionAllowed(tab, permission, url))
  view.webContents.setWindowOpenHandler(({ url }) => {
    host.openExternal(url)
    return { action: "deny" }
  })
  const navigate = createExternalTabNavigationHandler(tab, host.openExternal)
  view.webContents.on("will-navigate", navigate)
  view.webContents.on("will-redirect", navigate)
  view.webContents.on("did-navigate", (_event, url) => {
    if (isExternalTabURL(tab, url)) save(url)
  })
  view.webContents.on("did-navigate-in-page", (_event, url, main) => {
    if (main && isExternalTabURL(tab, url)) save(url)
  })
  void restoreSession(tab.partition, host.storage, host.log)
    .then(async () => {
      if (view.webContents.isDestroyed()) return
      await host.prepareNetwork?.(view.webContents)

      if (!view.webContents.isDestroyed())
        return view.webContents.loadURL(saved && isExternalTabURL(tab, saved) ? saved : tab.url)
    })
    .catch((error) => host.log("external tab load failed", error))
  return view
}

function initialization(tab?: DesktopTabInitialization) {
  return {
    ...(tab?.localAgent === undefined ? {} : { localAgent: tab.localAgent }),
    ...(tab?.welcomeText === undefined ? {} : { welcomeText: tab.welcomeText }),
    ...(tab?.suggestedQuestions === undefined ? {} : { suggestedQuestions: tab.suggestedQuestions }),
    ...(tab?.storageKeys === undefined ? {} : { storageKeys: tab.storageKeys }),
  }
}

function requireClient(event: IpcMainInvokeEvent, role: "bar" | "renderer" | "site" | "settings") {
  const client = clients.get(event.sender.id)
  if (!client || client.role !== role || event.senderFrame !== event.sender.mainFrame)
    throw new Error("Invalid desktop tab sender")
  if (role === "settings" && (!client.url || event.senderFrame.url !== client.url))
    throw new Error("Invalid settings origin")
  if (role === "site" && (!client.tab || new URL(event.senderFrame.url).origin !== new URL(client.tab.url).origin))
    throw new Error("Invalid desktop tab origin")
  return client
}

function isCredentials(value: unknown): value is { username: string; password: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "username" in value &&
    typeof value.username === "string" &&
    "password" in value &&
    typeof value.password === "string"
  )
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
