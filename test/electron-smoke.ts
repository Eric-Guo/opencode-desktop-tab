import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import type { ServerResponse } from "node:http"
import type { ConfigEntry, OpenCodeEvent, SessionMessageInfo } from "@opencode/client/promise"
import { Config } from "@opencode/schema/config"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { app, BrowserWindow, WebContentsView, ipcMain, Menu, dialog, nativeImage, webContents, session } from "electron"
import type { MainContext } from "@opencode/plugin/gui/main"
import type { BaseWindow, ContextMenuParams, MessageBoxOptions, SaveDialogOptions, WebContents } from "electron"
import { join } from "node:path"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import type { DesktopWindowHost, DesktopProxyHost } from "@opencode/desktop/extension"
import extension from "../src/main/index"
import { Effect, Schema } from "effect"
import { railCopy } from "../src/shared/copy"
import { settingsMessages } from "../src/shared/settings-copy"
import { channels, type RailMessage } from "../src/shared/api"
import {
  getContentView,
  getPrimaryWebContents,
  setWindowExtension,
  trackWebContents,
} from "../../desktop-electron/src/main/windows/content"
import { createHost } from "../../desktop-electron/src/main/plugin/host"
import { presentationFor } from "../../desktop-electron/src/main/windows/presentation"
import { createPanel } from "../../desktop-electron/src/main/windows/panel"
import { createEmbeds } from "../../desktop-electron/src/main/plugin/embeds"
import { createLifecycle } from "../../desktop-electron/src/main/plugin/lifecycle"
import { initialState } from "../../desktop-electron/src/main/lifecycle/machine"
import { saveImageAs } from "../../desktop-electron/src/main/files/image"
import { loadWebContents, registerRendererProtocol } from "../../desktop-electron/src/main/windows/protocol"
import { registerRendererScheme } from "../../desktop-electron/src/main/windows/scheme"
import { rendererFixture } from "../../desktop-electron/test/fixture/renderer"
import { openDatabase } from "../../desktop-electron/src/main/storage/database"
import { createStateStore } from "../../desktop-electron/src/main/storage/state"
import { createProxySettings } from "../../desktop-electron/src/main/proxy-settings"
import { createSessionProxy, getProxyEnvironment, getSessionProxyConfig } from "../../desktop-electron/src/main/proxy"
import { proxyFixture } from "../../desktop-electron/test/fixture/proxy"
import { emitIpcEvent } from "../../desktop-electron/src/main/ipc-events"
import { MenuCommandTriggered } from "../../desktop-electron/src/shared/ipc-rpc/events"
import { createMockServerHandler } from "../../app/e2e/utils/mock-server"
import { nexusFixture, verifyNexusSettings } from "./nexus"
import { nexusBrowserFixture } from "./nexus-browser"
// The shared API harness uses the probe's global declaration.
import type {} from "../../app/e2e/utils/visual-stability/probe"

const directory = process.env.DESKTOP_TAB_TEST_DIR!
const rendererRoot = join(directory, "renderer")
const screenshots = process.env.DESKTOP_TAB_SCREENSHOTS
const copy = settingsMessages.en
app.setPath("userData", directory)
app.setPath("home", directory)
process.env.OPENCODE_CONFIG_DIR = directory
delete process.env.XDG_CONFIG_HOME
delete process.env.THAPE_SSO_BEARER_API_KEY
delete process.env.NEXUS_MEMBER_TOKEN
registerRendererScheme()

// Startup cases close every window; only fixture cleanup should end the process.
app.on("window-all-closed", () => {})

async function main() {
  console.info("Electron fixture process", { pid: process.pid, executable: process.execPath, profile: directory })
  if (screenshots) await mkdir(screenshots, { recursive: true })
  let finishing: Promise<void> | undefined
  const exceptions: Error[] = []
  // Fail on teardown exceptions instead of letting Electron display a native error dialog.
  process.on("uncaughtException", (error) => {
    exceptions.push(error)
    console.error("Uncaught fixture exception", error)
    void finish(1)
  })
  const timeout = setTimeout(() => {
    console.error("Electron smoke timed out")
    void finish(1)
  }, 60000)
  let selected = "searchkimi"
  const changes: string[] = []
  let failure = false
  let empty = false
  let malformed = false
  let requests = 0
  let aborted = 0
  let pending: Promise<void> | undefined
  const userFile = join(directory, ".config/opencode/opencode.jsonc")
  let imageEmpty = false
  let imageFailure = false
  let supportsWebfetch = true
  let peerRefresh: Promise<void> | undefined
  const imageChanges: (string | null)[] = []
  const streams = new Set<ServerResponse>()
  const agentSessionID = "ses_desktop_history"
  const agentHistory = Array.from(
    { length: 18 },
    (_, index): SessionMessageInfo => ({
      id: `msg_desktop_history_${String(index).padStart(2, "0")}`,
      type: "user",
      text: `Retained transcript message ${index}\n\n${"A saved message in the packaged agent transcript. ".repeat(14)}`,
      time: { created: 1_700_000_000_000 + index },
    }),
  )
  const imageModels = [
    {
      ...Model.Info.default(Provider.ID.make("vipai"), Model.ID.make("gpt-image-2")),
      name: "GPT Image 2",
      type: "image",
    },
    {
      ...Model.Info.default(Provider.ID.make("google-image"), Model.ID.make("gemini-3-pro-image")),
      name: "Gemini",
      type: "image",
      variants: [{ id: Model.VariantID.make("detailed") }],
    },
  ]
  const configEntries: ConfigEntry[] = [
    {
      type: "document",
      path: join(directory, "thape-config/opencode.jsonc"),
      info: {
        websearch: { provider: "searchkimi" },
        experimental: { image_generate: { model: { providerID: "vipai", model: "gpt-image-2" } } },
      },
    },
  ]
  const api = createMockServerHandler({
    directory,
    project: { id: "proj_desktop_fixture", worktree: directory },
    sessions: [{ id: agentSessionID, title: "Packaged agent transcript", directory }],
    provider: { all: [], connected: [] },
    configEntries,
    pageMessages: (id) => ({ items: id === agentSessionID ? agentHistory : [] }),
  })
  const unpaired = { state: "unpaired", origin: "", model: "", directory: "", workspace: "" }
  let nexus = unpaired
  const nexusBrowser = nexusBrowserFixture(directory)
  let holdDiscovery: ((response: ServerResponse) => void) | undefined
  let holdBrowserSession: ((response: ServerResponse) => void) | undefined
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "*")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    if (holdDiscovery && request.url === "/api/experimental/nexus/extensions") return holdDiscovery(response)
    if (holdBrowserSession && request.url?.split("?")[0] === "/api/session/ses_nexus_browser_fixture")
      return holdBrowserSession(response)
    if (await nexusBrowser.handle(request, response)) return
    if (request.url?.startsWith("/api/experimental/nexus/")) {
      if (request.headers.authorization !== "Basic " + Buffer.from("opencode:fixture-password").toString("base64"))
        return response.writeHead(401).end()
      if (request.url.endsWith("/pair")) {
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(Buffer.from(chunk))
        const setup = JSON.parse(Buffer.concat(chunks).toString())
        nexus = {
          ...setup,
          state: "ready",
          identity: {
            agent: "agent",
            name: "OpenCode",
            runner: "runner",
            workspace: "workspace",
            workspaceName: "Workspace",
          },
        }
      }
      if (request.url.endsWith("/disconnect")) nexus = unpaired
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(nexus))
    }
    if (request.url?.startsWith("/api/event")) {
      streams.add(response)
      response.on("close", () => streams.delete(response))
      response.setHeader("content-type", "text/event-stream")
      response.write('data: {"id":"evt_fixture_connected","type":"server.connected","data":{}}\n\n')
      return
    }
    if (
      request.url?.startsWith("/api/model?") &&
      new URL(request.url, origin).searchParams.getAll("types").includes("image")
    ) {
      if (imageFailure) {
        response.writeHead(503).end()
        return
      }
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify({ location: { directory }, data: imageEmpty ? [] : imageModels }))
      return
    }
    if (request.url?.startsWith("/api/websearch/provider")) {
      requests++
      response.on("close", () => {
        if (!response.writableEnded) aborted++
      })
      assert.equal(
        request.headers.authorization,
        `Basic ${Buffer.from("opencode:fixture-password").toString("base64")}`,
      )
      assert.equal(new URL(request.url, origin).searchParams.get("location[directory]"), directory)
      if (failure) {
        response.writeHead(503).end()
        return
      }
      if (pending) await pending
      response.setHeader("content-type", "application/json")
      response.end(
        JSON.stringify({
          location: { directory },
          data: malformed
            ? [{ id: "exa", name: 42 }]
            : empty
              ? []
              : [
                  { id: "searchkimi", name: "Kimi" },
                  { id: "exa", name: "Exa" },
                  { id: "deepseek", name: "Unsupported fixture provider" },
                ],
        }),
      )
      return
    }
    if (request.url?.startsWith("/api/experimental/config")) {
      assert.equal(
        request.headers.authorization,
        `Basic ${Buffer.from("opencode:fixture-password").toString("base64")}`,
      )
      assert.equal(request.method, "PATCH")
      assert.equal(new URL(request.url, origin).searchParams.get("target"), "user")
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString())
      const patch = Schema.decodeUnknownSync(Config.Patch)(body)
      if (patch.experimental?.webfetch) {
        const provider = patch.experimental.webfetch.provider
        assert.deepEqual(body, { experimental: { webfetch: { provider } } })
        if (supportsWebfetch)
          configEntries.push({ type: "document", path: userFile, info: { experimental: { webfetch: { provider } } } })
        response.writeHead(204).end()
        return
      }
      if (patch.experimental?.image_generate !== undefined) {
        assert.deepEqual(Object.keys(body as object), ["experimental"])
        const value = patch.experimental.image_generate
        configEntries.forEach((entry) => {
          if (entry.type === "document" && entry.path === userFile) delete entry.info.experimental?.image_generate
        })
        if (value !== null)
          configEntries.push({ type: "document", path: userFile, info: { experimental: { image_generate: value } } })
        const model = typeof value === "object" && value !== null ? value.model : undefined
        imageChanges.push(
          model ? `${model.providerID}/${model.model}${model.variant ? `#${model.variant}` : ""}` : null,
        )
        response.writeHead(204).end()
        return
      }
      assert(body && typeof body === "object" && "websearch" in body)
      assert(
        body.websearch &&
          typeof body.websearch === "object" &&
          "provider" in body.websearch &&
          typeof body.websearch.provider === "string",
      )
      assert.deepEqual(Object.keys(body), ["websearch"])
      assert.deepEqual(Object.keys(body.websearch), ["provider"])
      selected = body.websearch.provider
      changes.push(selected)
      configEntries.push({ type: "document", path: userFile, info: { websearch: { provider: selected } } })
      response.writeHead(204).end()
      return
    }
    if (peerRefresh && request.method === "GET" && request.url?.split("?")[0] === "/api/config")
      return response.writeHead(503).end()
    if (request.url?.startsWith("/api/")) {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const result = await api.handler(
        new Request(`http://127.0.0.1${request.url}`, {
          method: request.method,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
          headers: { "content-type": "application/json" },
        }),
      )
      response.writeHead(result.status, Object.fromEntries(result.headers))
      response.end(Buffer.from(await result.arrayBuffer()))
      return
    }
    response.end("<!doctype html><title>Fixture</title><body>Fixture page</body>")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert(address && typeof address === "object")
  const origin = `http://127.0.0.1:${address.port}`
  const database = openDatabase(join(directory, "fixture.sqlite"))
  const storage = createStateStore(database.db)
  const proxy = createProxySettings(storage)
  let restarts = 0
  const proxyHost: DesktopProxyHost = {
    get: async () => proxy.get(),
    set: async (input) => proxy.set(input),
    restart: () => {
      restarts++
    },
  }
  storage.set("opencode.global.dat", "language", JSON.stringify({ locale: "en" }))
  process.env.ELECTRON_7777_RENDERER_URL = origin + "/legacy/"
  process.env.ELECTRON_PLM_MEETING_RENDERER_URL = origin + "/meeting/"
  delete process.env.ELECTRON_LOCAL_TWO_RENDERER_URL
  await mkdir(join(rendererRoot, "local-two"))
  await writeFile(
    join(rendererRoot, "local-two/index.html"),
    "<!doctype html><title>Local Two</title><body>Bundled agent</body>",
  )
  await writeFile(
    join(directory, "sigmaagents.jsonc"),
    JSON.stringify({
      desktopTabs: [
        { id: "opencode", title: "OpenCode", label: "O" },
        {
          id: "site",
          title: "Site",
          label: "S",
          url: origin,
          partition: "persist:smoke",
          localServer: true,
          localAgent: "7777",
          storageKeys: { sessionID: "site.session", sessionDirectory: "site.directory", promptDraft: "site.draft" },
          welcomeText: "Welcome",
          suggestedQuestions: ["Question"],
          releaseWhenLostFocus: true,
        },
        { id: "other", title: "Other", label: "X", url: origin, partition: "persist:smoke" },
        {
          id: "7777",
          title: "7777",
          label: "7777",
          html: "sigma-agents/7777.html",
          devHtml: "index.html",
          localAgent: "7777",
          welcomeText: "First agent",
          storageKeys: { sessionID: "first.session", sessionDirectory: "first.directory", promptDraft: "first.draft" },
          suggestedQuestions: ["First question"],
          releaseWhenLostFocus: true,
        },
        {
          type: "local",
          id: "7777-retained",
          title: "Retained 7777",
          label: "7777",
          html: "sigma-agents/7777.html",
          localAgent: "7777",
          skipDisplay: true,
        },
        {
          type: "local",
          id: "plm-meeting",
          title: "PLM Meeting",
          label: "Meeting",
          html: "sigma-agents/plm-meeting.html",
          devHtml: "index.html",
          devServerEnv: "ELECTRON_PLM_MEETING_RENDERER_URL",
          localAgent: "plm-meeting",
          welcomeText: "Meeting agent",
          storageKeys: {
            sessionID: "meeting.session",
            sessionDirectory: "meeting.directory",
            promptDraft: "meeting.draft",
          },
          suggestedQuestions: ["Meeting question"],
          releaseWhenLostFocus: true,
        },
        {
          type: "local",
          id: "nexus-ui",
          title: "Nexus UI",
          label: "Nexus",
          html: "sigma-agents/nexus-ui.html",
          localNexus: true,
          releaseWhenLostFocus: true,
        },
        {
          type: "local",
          id: "nexus-retained",
          title: "Retained Nexus",
          label: "N",
          html: "local-two/index.html",
          localNexus: true,
          skipDisplay: true,
        },
        {
          type: "local",
          id: "local-two",
          title: "Local Two",
          label: "Two",
          html: "local-two/index.html",
          localAgent: "second-agent",
          welcomeText: "Second agent",
          storageKeys: {
            sessionID: "second.session",
            sessionDirectory: "second.directory",
            promptDraft: "second.draft",
          },
          suggestedQuestions: ["Second question"],
          systemControlColor: "#123456",
        },
      ],
    }),
  )
  await app.whenReady()
  const nexusBackend = await nexusFixture(directory)
  await verifyProxyNetwork()
  registerRendererProtocol(rendererRoot)
  console.info("Electron fixture: app ready")
  extension.environment!({ resourcesPath: directory })
  assert.equal(process.env.OPENCODE_CONFIG_DIR, directory)
  await extension.initialize!()
  assert.deepEqual(extension.serviceCors!(), [origin])
  const settingsHost = {
    connection: async () => ({ url: origin, password: "fixture-password" }),
    proxy: proxyHost as DesktopProxyHost | undefined,
  }
  const subscriptions = new Map<string, Set<number>>()
  const fixtureWindows = new Set<BrowserWindow>()
  const pluginOptions = {
    appState: initialState,
    db: database.db,
    state: storage,
    entries: extension.plugins!(settingsHost).map((entry) => ({
      ...entry,
      async mainEntry() {
        const main = await entry.mainEntry!()
        return {
          default(ctx: never) {
            // These real Electron windows are created by the fixture outside the desktop registry.
            const context: MainContext = ctx
            context.windows.list = () => Array.from(fixtureWindows)
            return main.default(ctx)
          },
        }
      },
    })),
    cli: { version: "fixture", command: [process.execPath], development: true },
    subscriptions,
    servers: new Map(),
    restart: async () => {
      restarts++
    },
    log: (message: string) => console.error(message),
    write: () => {},
  }
  assert.throws(
    () => createHost({ ...pluginOptions, entries: [...pluginOptions.entries, ...pluginOptions.entries] }),
    /Duplicate bundled plugin ID/,
  )
  assert.throws(() => createHost({ ...pluginOptions, entries: [{ id: "ssh" }] }), /Duplicate bundled plugin ID/)
  const pluginHost = createHost(pluginOptions)
  const settingsCalls: { window: number; method: string }[] = []
  const observedHost: typeof pluginHost = {
    ...pluginHost,
    call(request, caller) {
      if (request.ipc === "sigmaagents.settings") {
        settingsCalls.push({ window: caller.window, method: request.method })
        if (request.method === "getFetch" && peerRefresh)
          return peerRefresh.then(() => pluginHost.call(request, caller))
      }
      return pluginHost.call(request, caller)
    },
  }
  const rendererBridge = await rendererFixture(origin, storage, {
    host: async () => observedHost,
    loaded: () => pluginHost,
    start: Effect.void,
    subscribe(ipc, window) {
      const windows = subscriptions.get(ipc) ?? new Set<number>()
      windows.add(window)
      subscriptions.set(ipc, windows)
      pluginHost.demand(ipc)

      return pluginHost.snapshot(ipc, window)
    },
    configure: () => {},
  })
  let pendingSiteInitialization: { connection: Promise<void>; observe(result: Promise<unknown>): void } | undefined
  const extensionHandlers = extension.ipc!({
    ...settingsHost,
    async connection() {
      if (pendingSiteInitialization) await pendingSiteInitialization.connection
      return settingsHost.connection()
    },
  })
  Object.entries(extensionHandlers).forEach(([channel, handler]) => {
    if (channel !== channels.siteInitialization) return ipcMain.handle(channel, handler)

    ipcMain.handle(channel, (event, ...args) => {
      const result = Promise.resolve(handler(event, ...args))
      pendingSiteInitialization?.observe(result)
      return result
    })
  })
  ipcMain.handle("desktop-window-snapshot", () => ({ storage: {}, plugins: rendererBridge.plugins }))
  const commands: string[] = []

  function create(
    id: string,
    primaryHtml = "index.html",
    beforeNetwork?: NonNullable<DesktopWindowHost["prepareNetwork"]>,
    siteStorage: DesktopWindowHost["storage"] = storage,
  ) {
    const win = new BrowserWindow({
      show: false,
      width: 1000,
      height: 700,
      ...(process.platform === "darwin" ? { titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 14 } } : {}),
      webPreferences: { backgroundThrottling: false },
    })
    fixtureWindows.add(win)
    win.once("closed", () => fixtureWindows.delete(win))
    const contents: WebContents[] = []
    const preloadErrors: string[] = []
    function track(value: WebContents) {
      value.setBackgroundThrottling(false)
      value.on("preload-error", (_event, preload, error) => preloadErrors.push(`${preload}: ${error.message}`))
      value.on("console-message", (event) => {
        if (event.level === "error") console.error("Fixture renderer", event.message)
      })
      contents.push(value)
    }
    const renderers: Parameters<DesktopWindowHost["createRenderer"]>[0][] = []
    const colors: (string | undefined)[] = []
    const saves: Promise<void>[] = []
    const shell = extension.createWindow!({
      presentation: presentationFor(win),
      connection: settingsHost.connection,
      window: win,
      id,
      preloadRoot: directory,
      storage: siteStorage,
      createRenderer(options) {
        renderers.push(options)
        const view = new WebContentsView({
          webPreferences: {
            preload: join(directory, "index.cjs"),
            additionalArguments: [
              "--opencode-window=" +
                encodeURIComponent(JSON.stringify({ id, packaged: false, firstLaunchPending: false })),
            ],
            backgroundThrottling: false,
            sandbox: true,
            contextIsolation: true,
          },
        })
        track(view.webContents)
        trackWebContents(win, view.webContents, true)
        rendererBridge.bind(view.webContents)
        void loadWebContents(view.webContents, options.id === "opencode" ? primaryHtml : options.html, {
          ...options,
          devURL: options.devURL ?? false,
        })
        return view
      },
      createPanel(options) {
        const view = createPanel(win, {
          rendererRoot,
          preloadRoot: directory,
          preload: options.preload,
          backgroundColor: "#12121f",
          openExternal: (url) => {
            commands.push(url)
          },
        })
        track(view.webContents)
        void loadWebContents(view.webContents, options.html, { devURL: false })

        return view
      },
      trackContents: (value) => {
        value.setBackgroundThrottling(false)
        track(value)
      },
      prepareNetwork: async (contents) => {
        await beforeNetwork?.(contents)
        if (contents.isDestroyed()) return

        await contents.session.setProxy(getSessionProxyConfig(proxy.active, getProxyEnvironment(proxy.active, {})))
      },
      load: (value, html) => loadWebContents(value, html, { devURL: false }),
      saveImageAs: (contents, url, context) => {
        const saving = saveImageAs(contents, url, context)
        saves.push(saving)
        return saving
      },
      openExternal: (url) => {
        commands.push(url)
      },
      command: (id) => {
        commands.push(id)
        emitIpcEvent(shell.primary, new MenuCommandTriggered({ id }))
      },
      setControlColor: (color) => {
        colors.push(color)
      },
      log: (message, error) => console.error(message, error),
    })
    setWindowExtension(win, shell)

    return {
      win,
      shell,
      bar: contents[0]!,
      renderers,
      colors,
      contents,
      preloadErrors,
      saves,
      dispose() {
        const closed = Promise.all(
          contents.map((contents) =>
            contents.isDestroyed()
              ? Promise.resolve()
              : new Promise<void>((resolve) => contents.once("destroyed", resolve)),
          ),
        )

        shell.dispose()
        win.destroy()

        return closed
      },
    }
  }
  async function loaded(contents: WebContents) {
    await until(async () => contents.getURL() && !contents.isLoadingMainFrame(), "renderer load")
  }

  async function verifyRetainedAgent(bar: WebContents, active: () => WebContents) {
    await active().executeJavaScript(`
      localStorage.setItem("opencode.7777.session.id", ${JSON.stringify(agentSessionID)});
      localStorage.setItem("opencode.7777.session.directory", ${JSON.stringify(directory)});
    `)
    const existing = new Set(streams)
    const select = (id: string) => bar.executeJavaScript(`window.desktopTabs.select(${JSON.stringify(id)})`)
    await select("7777-retained")
    const renderer = active()
    await loaded(renderer)
    assert.equal(renderer.getURL().split("#")[0], "oc://renderer/sigma-agents/7777.html")
    const row = '[data-timeline-row="UserMessage"][data-message-id="msg_desktop_history_17"]'
    const viewport = '[data-slot="session-message-scroller"] [data-scrollable]'
    await until(
      () =>
        renderer.executeJavaScript(`
          Boolean(document.querySelector(${JSON.stringify(row)})?.textContent.includes("Retained transcript message 17"))
        `),
      "packaged agent restored the saved transcript",
    )
    await until(async () => [...streams].some((stream) => !existing.has(stream)), "packaged agent subscribed to SSE")
    const assistantMessageID = "msg_desktop_live"
    const session = { sessionID: agentSessionID, assistantMessageID }
    const created = 1_700_000_000_020
    const base = { created, location: { directory } }
    const durable = { aggregateID: agentSessionID, version: 1 } as const
    const send = (event: OpenCodeEvent) => {
      streams.forEach((stream) => stream.write(`data: ${JSON.stringify(event)}\n\n`))
    }
    send({
      ...base,
      id: "evt_desktop_step",
      type: "session.step.started",
      durable: { ...durable, seq: 0 },
      data: { ...session, started: created, agent: "7777", model: { id: "fixture", providerID: "fixture" } },
    })
    send({
      ...base,
      id: "evt_desktop_text",
      type: "session.text.started",
      durable: { ...durable, seq: 1 },
      data: { ...session, ordinal: 0 },
    })
    send({
      ...base,
      id: "evt_desktop_delta_1",
      type: "session.text.delta",
      data: { ...session, ordinal: 0, delta: "The packaged agent is streaming" },
    })
    const assistantContains = (text: string) =>
      renderer.executeJavaScript(
        `document.querySelector(${JSON.stringify(viewport)}).textContent.includes(${JSON.stringify(text)})`,
      )
    await until(() => assistantContains("The packaged agent is streaming"), "live text reached the packaged transcript")
    const scrollTop = await renderer.executeJavaScript(`
      (() => {
        const viewport = document.querySelector(${JSON.stringify(viewport)});
        window.retainedRow = document.querySelector(${JSON.stringify(row)});
        viewport.focus({ preventScroll: true });
        viewport.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
        viewport.scrollTop = Math.floor((viewport.scrollHeight - viewport.clientHeight) / 2);
        return viewport.scrollTop;
      })()
    `)
    assert(scrollTop > 0, "seeded transcript must overflow the viewport")
    await select("local-two")
    assert.notEqual(active(), renderer)
    send({
      ...base,
      id: "evt_desktop_delta_2",
      type: "session.text.delta",
      data: { ...session, ordinal: 0, delta: " while hidden." },
    })
    await until(
      () => assistantContains("The packaged agent is streaming while hidden."),
      "retained agent consumed the next delta while hidden",
    )
    await select("7777-retained")
    assert.equal(active(), renderer)
    const restored = await renderer.executeJavaScript(`
      ({
        sameRow: document.querySelector(${JSON.stringify(row)}) === window.retainedRow,
        scrollTop: document.querySelector(${JSON.stringify(viewport)}).scrollTop,
      })
    `)
    assert.equal(restored.sameRow, true)
    assert(Math.abs(restored.scrollTop - scrollTop) <= 1, "tab switch preserved the transcript scroll position")
    console.info("Packaged 7777 transcript: saved history, hidden streaming, row identity, and scroll retained")
  }

  async function verifyInitialPreparation() {
    const preparation = () => ({
      started: Promise.withResolvers<WebContents>(),
      finish: Promise.withResolvers<void>(),
    })
    for (const tab of ["site", "nexus-ui"]) {
      const attempts = [preparation(), preparation(), preparation()] as const
      const [first, retry, closed] = attempts
      let next = 0
      let cookieReads = 0
      const fixture = create(
        `preparation-${tab}`,
        "local-two/index.html",
        (contents) => {
          const attempt = attempts[next++]
          assert(attempt, "unexpected preparation attempt")
          attempt.started.resolve(contents)
          return attempt.finish.promise
        },
        {
          ...storage,
          get(namespace, key) {
            if (namespace === "opencode.desktop-tab-cookies" && ++cookieReads === 1)
              throw new Error("fixture cookie storage read failed")

            return storage.get(namespace, key)
          },
        },
      )
      const busy = (value: boolean) =>
        fixture.bar.executeJavaScript(`document.querySelector('#reload').getAttribute('aria-busy') === '${value}'`)
      const select = (id: string) => fixture.bar.executeJavaScript(`window.desktopTabs.select(${JSON.stringify(id)})`)

      try {
        await loaded(fixture.bar)

        await fixture.bar.executeJavaScript(`
          window.railMessages = [];
          window.stopRailMessages = window.desktopTabs.subscribe((message) => window.railMessages.push(message));
          undefined;
        `)
        await until(
          () => fixture.bar.executeJavaScript("window.railMessages.some(message => message.type === 'tabs')"),
          "rail subscriber receives tabs before presentation is available",
        )

        // The plain primary cannot publish a second appearance while navigation is in progress.
        presentationFor(fixture.win).set({
          mode: "light",
          locale: "en",
          direction: "ltr",
          variables: {},
          stylesheets: [],
        })
        await until(
          () => fixture.bar.executeJavaScript("window.railMessages.some(message => message.type === 'presentation')"),
          "rail subscriber receives a presentation update",
        )
        await fixture.bar.executeJavaScript("window.railMessages.length = 0")

        await select(tab)
        if (tab === "site") {
          await until(
            () =>
              fixture.bar.executeJavaScript(
                `document.querySelector('#reload').title === ${JSON.stringify(railCopy.pageLoadFailed)}`,
              ),
            "cookie restore failure offers retry",
          )
          assert.equal(next, 0, "network preparation waits for cookie restoration")
          assert.equal(cookieReads, 1)
          await fixture.bar.executeJavaScript("window.desktopTabs.reload()")
        }
        const view = await first.started.promise
        const closeListeners = view.listenerCount("destroyed")
        assert.equal(view.getURL(), "")
        await until(() => busy(true), `${tab} load is pending during preparation`)
        await fixture.bar.executeJavaScript("window.desktopTabs.reload()")
        assert.equal(next, 1, "reload does not start a second preparation")

        first.finish.reject(new Error("fixture preparation failed"))
        await until(
          () =>
            fixture.bar.executeJavaScript(
              `document.querySelector('#reload').title === ${JSON.stringify(railCopy.pageLoadFailed)}`,
            ),
          `${tab} preparation failure offers retry`,
        )
        assert.equal(await busy(false), true)
        assert.equal(view.getURL(), "")

        await fixture.bar.executeJavaScript("window.desktopTabs.reload()")
        assert.equal(await retry.started.promise, view)
        if (tab === "site") {
          assert.equal(cookieReads, 2, "network retry reuses the completed cookie restore")
          assert.equal(view.listenerCount("destroyed"), closeListeners)
        }
        await until(() => busy(true), `${tab} retry reenters preparation`)
        retry.finish.resolve()
        await loaded(view)
        await until(
          () =>
            fixture.bar.executeJavaScript(
              `document.querySelector('#reload').title === ${JSON.stringify(railCopy.reload)} &&
               document.querySelector('#reload').getAttribute('aria-busy') === 'false'`,
            ),
          `${tab} initial navigation settled after preparation`,
        )
        const primary = fixture.shell.primary
        await loaded(primary)
        const hiddenNavigation = new Promise<void>((resolve) => primary.once("did-navigate-in-page", () => resolve()))
        // Chromium skips history entries created without user activation when navigating back.
        await primary.executeJavaScript("history.pushState(null, '', '#rail-hidden')", true)
        await hiddenNavigation
        assert(primary.navigationHistory.canGoBack(), "the hidden page has a back entry")

        await select("opencode")
        await until(
          () =>
            fixture.bar.executeJavaScript(
              "document.querySelector('#tabs [aria-current=page]')?.title === 'OpenCode' && !document.querySelector('#back').disabled",
            ),
          "selection reads the previously hidden page's current history",
        )
        const messages: RailMessage[] = await fixture.bar.executeJavaScript(
          "window.stopRailMessages(); window.railMessages",
        )
        const whileActive = messages.slice(0, -1)
        assert(
          whileActive.some((message) => message.type === "navigation" && message.state.navigation.load === "ready"),
          `rail subscriber receives ${tab} navigation completion`,
        )
        assert(
          whileActive.every(
            (message) => message.type === "navigation" && message.state.active === tab && !("tabs" in message.state),
          ),
          `${tab} navigation sends only active navigation state`,
        )

        await select(tab)
        const retiring = await closed.started.promise
        if (tab === "site") assert.equal(cookieReads, 3, "last owner closing releases the cookie restore")

        let navigations = 0
        retiring.on("did-start-navigation", () => navigations++)
        const destroyed = new Promise<void>((resolve) => retiring.once("destroyed", resolve))
        await select("opencode")
        await destroyed
        closed.finish.resolve()
        await new Promise<void>((resolve) => setImmediate(resolve))
        assert.equal(navigations, 0)
        assert.equal(fixture.shell.active(), fixture.shell.primary)
      } finally {
        attempts.forEach((attempt) => attempt.finish.resolve())
        await fixture.dispose()
      }
    }
  }

  try {
    const config = await readFile(join(directory, "sigmaagents.jsonc"), "utf8")

    // Plain primary pages keep the settings plugin inactive while sidebar startup reads persisted metadata.
    for (const skipDisplay of [undefined, false, true]) {
      await writeFile(
        join(directory, "sigmaagents.jsonc"),
        JSON.stringify({
          desktopTabs: [
            { id: "opencode", title: "OpenCode", label: "O" },
            {
              id: "nexus-ui",
              title: "Nexus UI",
              label: "Nexus",
              html: "sigma-agents/nexus-ui.html",
              localNexus: true,
              skipDisplay,
            },
          ],
        }),
      )
      await extension.initialize!()

      for (const saved of [false, true]) {
        if (saved)
          storage.set(
            "plugin.sigmaagents",
            "nexus-native",
            JSON.stringify({ origin: nexusBackend.origin, token: "fixture" }),
          )
        if (!saved) storage.delete("plugin.sigmaagents", "nexus-native")
        const startup = create("nexus-startup", "local-two/index.html")

        try {
          await loaded(startup.bar)
          await until(
            () => startup.bar.executeJavaScript("Boolean(document.querySelector('#tabs button[title=OpenCode]'))"),
            "initial sidebar state",
          )
          assert.equal(
            await startup.bar.executeJavaScript("Boolean(document.querySelector('#tabs button[title=\"Nexus UI\"]'))"),
            skipDisplay !== true && saved,
            `Nexus startup visibility: ${JSON.stringify({ skipDisplay, saved })}`,
          )
        } finally {
          await startup.dispose()
        }
      }
    }

    delete process.env.NEXUS_MEMBER_TOKEN
    storage.delete("plugin.sigmaagents", "nexus-native")
    await writeFile(join(directory, "sigmaagents.jsonc"), config)
    await extension.initialize!()
    await verifyInitialPreparation()
    // Fixture windows are outside the application registry; start this entry before their initial snapshot.
    await pluginHost.reload("sigmaagents")

    const first = create("first")
    console.info("Electron fixture: window created")
    await loaded(first.bar)
    assert.deepEqual(first.preloadErrors, [], "production preloads must initialize inside the Electron sandbox")
    assert.notEqual(first.bar.session, first.shell.primary.session)
    assert.equal(await first.bar.executeJavaScript("typeof window.electron"), "undefined")
    await loaded(first.shell.primary)
    await until(
      () =>
        first.shell.primary.executeJavaScript(
          "[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Settings')",
        ),
      "real desktop home",
    )
    assert.equal(first.shell.contentView instanceof WebContentsView, false)
    assert.equal(first.shell.contentView!.children.length, 1)
    const renderer = first.shell.contentView!.children[0]!
    assert(renderer instanceof WebContentsView)
    assert.equal(renderer.webContents, first.shell.primary)
    assert.equal(renderer.getBounds().x, 0)
    assert.equal(first.shell.contentView!.getBounds().x, 80)
    assert.equal(first.shell.contentView!.getVisible(), true)
    await verifyPluginEmbed(first.win)
    assert.deepEqual(
      await first.bar.executeJavaScript("[...document.querySelectorAll('#tabs button')].map(button => button.title)"),
      ["OpenCode", "Site", "Other", "7777", "PLM Meeting", "Local Two"],
    )
    assert.deepEqual(
      await first.bar.executeJavaScript(
        "['OpenCode', '7777', 'PLM Meeting'].map(title => document.querySelector('#tabs button[title=\"' + title + '\"] .tab-icon').textContent)",
      ),
      ["Σ", "7", "M"],
    )
    assert.equal(await first.bar.executeJavaScript("document.body.dataset.platform"), process.platform)
    await until(
      () =>
        first.bar.executeJavaScript(
          "getComputedStyle(document.documentElement).getPropertyValue('--font-family-sans').trim().length > 0",
        ),
      "rail presentation",
    )
    await first.bar.executeJavaScript(
      "window.focusedTab = document.querySelector('#tabs button'); window.focusedTab.focus(); window.desktopTabs.action('subscribe')",
    )
    assert.equal(
      await first.bar.executeJavaScript(
        "document.querySelector('#tabs button') === window.focusedTab && document.activeElement === window.focusedTab",
      ),
      true,
    )
    const presentation = presentationFor(first.win).get()!
    const setRailPresentation = (value: typeof presentation) =>
      first.shell.primary.executeJavaScript(`window.fixtureRpc('WindowSetPanelPresentation', ${JSON.stringify(value)})`)
    await writeFile(join(rendererRoot, "rail-fixture.css"), ":root { --rail-fixture: active; }")
    await setRailPresentation({
      mode: "dark",
      locale: "zh",
      motion: "reduce",
      direction: "rtl",
      variables: { "--text-base": "rgb(11, 22, 33)", "--unexpected": "discard" },
      stylesheets: ["oc://renderer/rail-fixture.css", "oc://other/assets/untrusted.css"],
    })
    assert.equal(presentationFor(first.win).get()?.variables["--unexpected"], undefined)
    assert.deepEqual(presentationFor(first.win).get()?.stylesheets, ["oc://renderer/rail-fixture.css"])
    const hasRailPresentation = () =>
      first.bar.executeJavaScript(`
        (() => {
          const root = document.documentElement
          return root.style.colorScheme === 'dark' && root.dataset.motion === 'reduce' &&
            root.lang === 'zh' && root.dir === 'rtl' && root.style.getPropertyValue('--text-base') === 'rgb(11, 22, 33)' &&
            getComputedStyle(root).getPropertyValue('--rail-fixture').trim() === 'active'
        })()
      `)
    await until(hasRailPresentation, "rail follows primary presentation")
    assert.equal(await first.bar.executeJavaScript("document.activeElement === window.focusedTab"), true)

    const railReloaded = new Promise<void>((resolve) => first.bar.once("did-finish-load", resolve))
    first.bar.reload()
    await railReloaded
    await until(
      async () =>
        (await hasRailPresentation()) &&
        (await first.bar.executeJavaScript(
          "document.querySelector('#tabs [aria-current=page]')?.title === 'OpenCode'",
        )),
      "reloaded rail receives tabs and current presentation",
    )
    await setRailPresentation({ mode: "light", locale: "en", direction: "ltr", variables: {}, stylesheets: [] })
    await until(
      () =>
        first.bar.executeJavaScript(`
          document.documentElement.dir === 'ltr' &&
            document.documentElement.style.getPropertyValue('--text-base') === '' &&
            !document.querySelector('link[href="oc://renderer/rail-fixture.css"]')
        `),
      "rail removes obsolete theme variables and stylesheets",
    )
    await setRailPresentation(presentation)

    if (process.platform === "darwin") {
      first.win.showInactive()
      assert.deepEqual(first.win.getWindowButtonPosition(), { x: 14, y: 14 })
      const navigationTop = await first.bar.executeJavaScript(
        "document.querySelector('#page-navigation').getBoundingClientRect().top",
      )
      assert.equal(
        await first.bar.executeJavaScript("getComputedStyle(document.querySelector('main')).paddingTop"),
        "40px",
      )
      assert(navigationTop >= 40, "navigation controls must clear the native macOS traffic lights")
      console.info("macOS native titlebar verified", {
        trafficLights: first.win.getWindowButtonPosition(),
        navigationTop,
      })
      first.win.hide()
    }
    await first.bar.executeJavaScript("document.querySelector('#help').click(); window.desktopTabs.action('subscribe')")
    assert.equal(commands.pop(), "https://plm.thape.com.cn/projects/opencode/wiki/01-shi-yong-shuo-ming")
    assert.deepEqual(
      first.renderers.map((options) => options.id),
      ["opencode"],
    )
    assert.equal(
      await first.bar.executeJavaScript("document.querySelector('#back').getAttribute('aria-label')"),
      "Back",
    )
    await first.bar.executeJavaScript("window.desktopTabs.select('site')")
    assert.equal(first.shell.contentView!.getVisible(), false)
    const site = first.shell.active()
    await loaded(site)
    const data = await site.executeJavaScript("window.api.awaitInitialization()")
    assert.equal(data.password, "fixture-password")
    assert.equal(data.localAgent, "7777")
    assert.deepEqual(data.storageKeys, {
      sessionID: "site.session",
      sessionDirectory: "site.directory",
      promptDraft: "site.draft",
    })
    assert.deepEqual(data.suggestedQuestions, ["Question"])
    await until(
      () => first.bar.executeJavaScript("document.querySelector('#reload').getAttribute('aria-busy') === 'false'"),
      "main page load settled",
    )
    await site.executeJavaScript(`new Promise(resolve => {
      const frame = document.createElement('iframe');
      frame.onload = resolve;
      frame.src = '/embedded-view';
      document.body.append(frame);
    })`)
    await first.bar.executeJavaScript("window.desktopTabs.action('subscribe')")
    assert.equal(
      await first.bar.executeJavaScript("document.querySelector('#reload').getAttribute('aria-busy')"),
      "false",
      "iframe navigation must not mark the main page as loading",
    )
    await site.loadURL(origin + "/page2")
    await first.bar.executeJavaScript(
      "document.querySelector('#settings').click(); window.desktopTabs.action('subscribe')",
    )
    const settings = first.shell.active()
    console.info("Electron fixture: settings opened")
    first.win.show()
    await loaded(settings)
    assert.equal(settings, first.shell.primary)
    assert.equal(first.shell.contentView!.getVisible(), true)
    const generalSettings = () =>
      settings.executeJavaScript(
        "Boolean(document.querySelector('[data-action=settings-language]')?.checkVisibility())",
      )
    async function chooseSigmaSettings() {
      await until(generalSettings, "gear opens General settings")
      await settings.executeJavaScript("document.querySelector('button[data-value=sigmaagents]').click()")
    }
    await chooseSigmaSettings()
    await until(
      () =>
        settings.executeJavaScript("Boolean(document.querySelector('[data-testid=settings-screen] .sigma-settings'))"),
      "SigmaAgents page inside original OpenCode settings",
    )
    assert.equal(
      await settings.executeJavaScript("document.querySelector('.settings-tab-title').textContent"),
      "SigmaAgents settings",
    )
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#proxy-mode [data-component=select-v2]')?.matches(':not([data-disabled])')",
        ),
      "proxy settings loaded",
    )
    failure = true
    const nexusPeer = create("nexus-peer", "local-two/index.html")

    try {
      await loaded(nexusPeer.bar)
      await verifyNexusSettings(settings, storage, nexusBackend, [first.bar, nexusPeer.bar], origin)
    } finally {
      await nexusPeer.dispose()
    }
    await openSelect(settings, "#proxy-mode [data-component=select-v2]")
    await settings.executeJavaScript(
      `[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(copy.proxyManual)}).click()`,
    )
    await settings.executeJavaScript(`
      document.querySelector('#proxy-url').value = 'http://127.0.0.1:7890';
      document.querySelector('#proxy-url').dispatchEvent(new Event('input', {bubbles:true}));
      window.dispatchEvent(new Event('focus'));
    `)
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#status')?.textContent === ${JSON.stringify(copy.searchFailed)}`,
        ),
      "server failure with unsaved proxy input",
    )
    assert.equal(
      await settings.executeJavaScript("document.querySelector('#proxy-url').value"),
      "http://127.0.0.1:7890",
    )
    await settings.executeJavaScript("document.querySelector('#proxy-save').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "!(document.querySelector('#proxy-restart')?.hidden ?? true) && !document.querySelector('#proxy-restart').disabled",
        ),
      "proxy saved without service",
    )
    assert.equal(restarts, 0)
    assert.deepEqual(proxy.active, { mode: "default" })
    assert.equal(createProxySettings(createStateStore(database.db)).active.mode, "manual")
    await settings.executeJavaScript("window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'restart'})")
    assert.equal(restarts, 1)
    // The fixture records relaunch instead of quitting; reopening exercises the saved form.
    await settings.executeJavaScript("document.querySelector('.settings-back').click()")
    await first.bar.executeJavaScript("document.querySelector('#settings').click()")
    await chooseSigmaSettings()
    await until(
      () => settings.executeJavaScript("document.querySelector('#proxy-url')?.value === 'http://127.0.0.1:7890'"),
      "saved proxy reopens",
    )
    assert.deepEqual(
      await settings.executeJavaScript(
        "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'manual',url:'socks5://localhost:1080',bypass:''}})",
      ),
      { ok: false, error: "invalid" },
    )
    settingsHost.proxy = undefined
    await settings.executeJavaScript("document.querySelector('#proxy-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#proxy-status').textContent === ${JSON.stringify(copy.proxyUnavailable)}`,
        ),
      "older host proxy fallback",
    )
    settingsHost.proxy = proxyHost
    await settings.executeJavaScript("document.querySelector('#proxy-retry').click()")
    const proxyRestartPending = () =>
      settings.executeJavaScript(
        "Boolean(document.querySelector('#proxy-restart')) && !document.querySelector('#proxy-retry').disabled",
      )
    await until(proxyRestartPending, "proxy capability restored with a pending restart")
    await openSelect(settings, "#proxy-mode [data-component=select-v2]")
    await settings.executeJavaScript(
      `[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(copy.proxyDefault)}).click()`,
    )
    const saveStarted = Promise.withResolvers<void>()
    const finishSave = Promise.withResolvers<void>()
    settingsHost.proxy = {
      ...proxyHost,
      async set(input) {
        saveStarted.resolve()
        await finishSave.promise
        return proxyHost.set(input)
      },
    }

    try {
      await settings.executeJavaScript("document.querySelector('#proxy-save').click()")
      await saveStarted.promise
      await settings.executeJavaScript("document.querySelector('.settings-back').click()")
      await first.bar.executeJavaScript("document.querySelector('#settings').click()")
      await chooseSigmaSettings()
      await until(proxyRestartPending, "reopened proxy form reads the settings before the save")
      finishSave.resolve()
      await until(
        () =>
          settings.executeJavaScript(
            "document.querySelector('#proxy-retry')?.disabled === false && !document.querySelector('#proxy-restart')",
          ),
        "reopened proxy form refreshes after its previous save completes",
      )
    } finally {
      finishSave.resolve()
      settingsHost.proxy = proxyHost
    }
    // The reopened form kept its draft. Save it in this page before testing later updates from other windows.
    await settings.executeJavaScript("document.querySelector('#proxy-save').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#proxy-save').disabled && !document.querySelector('#proxy-retry').disabled",
        ),
      "proxy reset draft is saved",
    )
    failure = false
    await settings.executeJavaScript("document.querySelector('#retry').click()")
    await until(
      () => settings.executeJavaScript("!(document.querySelector('#save')?.disabled ?? true)"),
      "search settings recovered",
    )
    if (process.env.DESKTOP_TAB_TEST_PROXY_ONLY === "1") {
      first.win.show()
      const rogue = new BrowserWindow({
        show: false,
        webPreferences: { preload: join(directory, "index.cjs"), sandbox: true, contextIsolation: true },
      })
      rendererBridge.bind(rogue.webContents)
      await rogue.loadURL(origin)
      await assert.rejects(
        () =>
          rogue.webContents.executeJavaScript(
            "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'direct'}})",
          ),
        /plugin.caller.invalid/,
      )
      await assert.rejects(
        () =>
          rogue.webContents.executeJavaScript(
            "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'restart'})",
          ),
        /plugin.caller.invalid/,
      )
      rogue.destroy()
      await settings.loadURL("data:text/html,<body>Untrusted settings</body>")
      await assert.rejects(
        () =>
          settings.executeJavaScript(
            "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'direct'}})",
          ),
        /plugin.caller.invalid/,
      )
      console.info(
        "Proxy Electron smoke passed: durable save/reopen, deferred restart, offline editing, unsaved input, missing proxy capability, sender/origin checks, HTTP/HTTPS and CONNECT",
      )
      await finish(0)
      return
    }
    await until(
      () =>
        settings.executeJavaScript("document.querySelector('#image-effective')?.textContent === 'vipai/gpt-image-2'"),
      "image default loaded",
    )
    await openSelect(settings, "#image-model [data-component=select-v2]")
    await settings.executeJavaScript(
      "[...document.querySelectorAll('[role=option]')].find(item => item.textContent.includes('detailed')).click()",
    )
    // This page has already closed and reopened. Each live section should receive the event once.
    const methodsSince = (index: number) =>
      settingsCalls
        .slice(index)
        .filter((call) => call.window === first.win.id)
        .map((call) => call.method)
    for (const [types, expected] of [
      [["config.updated"], ["get", "getFetch", "getImage"]],
      [["model.updated"], ["getImage"]],
      [["websearch.updated"], ["get"]],
      [
        ["config.updated", "model.updated", "websearch.updated"],
        ["get", "getFetch", "getImage"],
      ],
    ] as const) {
      const start = settingsCalls.length
      const events = types
        .map(
          (type) =>
            `data: ${JSON.stringify({ id: `evt_settings_${start}_${type}`, type, location: { directory }, data: {} })}\n\n`,
        )
        .join("")
      streams.forEach((stream) => stream.write(events))
      await until(
        async () => expected.every((method) => methodsSince(start).includes(method)),
        types.join(", ") + " reaches its settings forms",
      )
      await until(
        () =>
          settings.executeJavaScript(
            "!document.querySelector('#image-save').disabled && !document.querySelector('#retry').disabled",
          ),
        types.join(", ") + " retains the unsaved image choice",
      )
      assert.deepEqual(methodsSince(start).sort(), expected)
    }

    assert.equal(await settings.executeJavaScript("document.querySelector('#fetch-effective').textContent"), "Direct")
    await openSelect(settings, "#fetch-provider [data-component=select-v2]")
    assert.deepEqual(
      await settings.executeJavaScript(
        "[...document.querySelectorAll('[role=option]')].map(option => option.textContent.trim())",
      ),
      ["Direct", "Kimi", "Exa"],
    )
    await settings.executeJavaScript(
      "[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === 'Kimi').click()",
    )
    // An older config API can accept a patch while dropping a field it does not recognize.
    supportsWebfetch = false
    await settings.executeJavaScript("document.querySelector('#fetch-save').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#fetch-status').textContent === ${JSON.stringify(copy.fetchFailed)}`,
        ),
      "unsupported config write reports failure",
    )
    const fetchRetryStart = settingsCalls.length
    await settings.executeJavaScript("document.querySelector('#fetch-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "!document.querySelector('#fetch-retry').disabled && !document.querySelector('#fetch-status').textContent",
        ),
      "fetch retry rereads settings after the failed readback",
    )
    assert.deepEqual(methodsSince(fetchRetryStart), ["getFetch"])
    assert.equal(
      await settings.executeJavaScript(
        "document.querySelector('#fetch-provider [data-slot=select-v2-value-text]').textContent",
      ),
      "Kimi",
    )
    supportsWebfetch = true
    await settings.executeJavaScript("document.querySelector('#fetch-save').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#fetch-effective').textContent === 'Kimi' && !document.querySelector('#fetch-retry').disabled",
        ),
      "saved fetch provider",
    )
    assert.equal(await settings.executeJavaScript("document.querySelector('#fetch-source').textContent"), userFile)
    assert.equal(changes.length, 0)
    configEntries.push({
      type: "document",
      path: join(directory, "overrides.json"),
      info: { experimental: { webfetch: { provider: "direct" } } },
    })
    await settings.executeJavaScript("document.querySelector('#fetch-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#fetch-status').textContent === ${JSON.stringify(copy.searchOverridden)} && document.querySelector('#fetch-effective').textContent === 'Direct'`,
        ),
      "fetch provider override",
    )
    assert.equal(
      await settings.executeJavaScript(
        "document.querySelector('#fetch-provider [data-slot=select-v2-value-text]').textContent",
      ),
      "Kimi",
    )
    configEntries.pop()
    await assert.rejects(
      () =>
        settings.executeJavaScript(
          "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setFetch',input:'tavily'})",
        ),
      /input/,
    )

    const peer = create("settings-writer", "local-two/index.html")
    try {
      await loaded(peer.shell.primary)
      // Apply the same language update a second window sends while the image form has unsaved edits.
      const beforeLocale = settingsCalls.length
      await settings.executeJavaScript("document.querySelector('#image-model').dataset.mounted = 'yes'")
      for (const locale of ["zh", "en"] as const) {
        await peer.shell.primary.executeJavaScript(`{
          const channel = new BroadcastChannel("opencode.persist:opencode.global.dat:language")
          channel.postMessage({ key: "language", newValue: JSON.stringify({ locale: "${locale}" }), url: location.href })
          channel.close()
        }`)
        await until(
          () =>
            settings.executeJavaScript(
              `document.querySelector('#image-title')?.textContent === ${JSON.stringify(settingsMessages[locale].imageTitle)}`,
            ),
          `open settings switch to ${locale}`,
        )
        assert(
          await settings.executeJavaScript(
            "document.querySelector('#image-model')?.dataset.mounted === 'yes' && !document.querySelector('#image-save').disabled",
          ),
          "language changes keep the edited form mounted",
        )
      }
      assert.deepEqual(methodsSince(beforeLocale), [])

      const fetchStart = settingsCalls.length
      // Only the writer sees the failed readback. Let the peer read the committed value after recovery.
      const recovery = Promise.withResolvers<void>()
      peerRefresh = recovery.promise
      try {
        await assert.rejects(
          () =>
            peer.shell.primary.executeJavaScript(
              "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setFetch',input:'exa'})",
            ),
          /failed/,
        )
      } finally {
        peerRefresh = undefined
        recovery.resolve()
      }
      await until(
        () => settings.executeJavaScript("document.querySelector('#fetch-effective').textContent === 'Exa'"),
        "peer reads the saved fetch provider after the writer's readback fails",
      )
      assert.deepEqual(methodsSince(fetchStart), ["getFetch"])
      const index = settingsCalls.length
      await peer.shell.primary.executeJavaScript(
        "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'direct'}})",
      )
      await until(
        () => settings.executeJavaScript("document.querySelector('#proxy-mode')?.textContent.includes('Direct')"),
        "peer proxy save refreshes the open form",
      )
      assert.deepEqual(methodsSince(index), ["getProxy"])
      await peer.shell.primary.executeJavaScript(
        "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'default'}})",
      )
      await until(
        () => settings.executeJavaScript("!document.querySelector('#proxy-mode')?.textContent.includes('Direct')"),
        "peer proxy reset",
      )
    } finally {
      await peer.dispose()
    }

    await settings.executeJavaScript("document.querySelector('#image-save').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#image-effective')?.textContent === 'google-image/gemini-3-pro-image#detailed'",
        ),
      "image preference saved",
    )
    assert.deepEqual(imageChanges, ["google-image/gemini-3-pro-image#detailed"])
    await settings.executeJavaScript("document.querySelector('.settings-back').click()")
    await first.bar.executeJavaScript("document.querySelector('#settings').click()")
    await chooseSigmaSettings()
    await until(
      () => settings.executeJavaScript("document.querySelector('#image-model')?.textContent.includes('detailed')"),
      "saved image variant restored",
    )
    imageEmpty = true
    await settings.executeJavaScript("document.querySelector('#image-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#image-status')?.textContent === ${JSON.stringify(copy.imageUnavailable)}`,
        ),
      "unavailable image preference retained",
    )
    imageEmpty = false
    imageFailure = true
    await settings.executeJavaScript("document.querySelector('#image-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#image-status')?.textContent === ${JSON.stringify(copy.imageFailed)}`,
        ),
      "image failure is retryable",
    )
    imageFailure = false
    await settings.executeJavaScript("document.querySelector('#image-retry').click()")
    await until(
      () => settings.executeJavaScript("!document.querySelector('#image-retry').disabled"),
      "image model list recovered",
    )
    await openSelect(settings, "#image-model [data-component=select-v2]")
    await settings.executeJavaScript(
      ` [...document.querySelectorAll('[role=option]')].find(item => item.textContent.trim() === ${JSON.stringify(copy.imageDefault)}).click()`,
    )
    await settings.executeJavaScript("document.querySelector('#image-save').click()")
    await until(
      () =>
        settings.executeJavaScript("document.querySelector('#image-effective')?.textContent === 'vipai/gpt-image-2'"),
      "image default restored",
    )
    assert.deepEqual(imageChanges, ["google-image/gemini-3-pro-image#detailed", null])
    for (const input of [42, {}, "gpt-image-2", "bad/model#"])
      await assert.rejects(
        () =>
          settings.executeJavaScript(
            `window.fixtureRpc('PluginCall',${JSON.stringify({ ipc: "sigmaagents.settings", method: "setImage", input })})`,
          ),
        /input/,
      )
    console.info(
      "Electron fixture: image models, variants, save/reopen, defaults, unavailable choices and retry passed",
    )
    await settings.executeJavaScript("window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'get'})")

    await openSelect(settings, "#provider [data-component=select-v2]")
    assert.deepEqual(
      await settings.executeJavaScript(
        "[...document.querySelectorAll('[role=option]')].map(option => option.textContent.trim())",
      ),
      ["Kimi", "Exa"],
    )
    settings.sendInputEvent({ type: "keyDown", keyCode: "Down" })
    settings.sendInputEvent({ type: "keyUp", keyCode: "Down" })
    settings.sendInputEvent({ type: "keyDown", keyCode: "Return" })
    settings.sendInputEvent({ type: "keyUp", keyCode: "Return" })
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#provider [data-slot=select-v2-value-text]')?.textContent.trim() === 'Exa' && !document.querySelector('#provider [data-component=select-v2]').hasAttribute('data-expanded')",
        ),
      "search provider selected with the keyboard",
    )
    await settings.executeJavaScript("document.querySelector('#save').click()")

    const deadline = Date.now() + 10000
    while (
      !changes.includes("exa") ||
      !(await settings.executeJavaScript(
        `document.querySelector('#status')?.textContent === ${JSON.stringify(copy.searchSaved)}`,
      ))
    ) {
      if (Date.now() > deadline) throw new Error("Settings save timed out")
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.deepEqual(changes, ["exa"])
    assert.equal(await settings.executeJavaScript("document.querySelector('#effective').textContent"), "exa")
    assert.equal(await settings.executeJavaScript("document.querySelector('#source').textContent"), userFile)
    configEntries.push({
      type: "document",
      path: "/fixture/managed/opencode.jsonc",
      info: { websearch: { provider: "searchkimi" } },
    })
    await settings.executeJavaScript("document.querySelector('#retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#status')?.textContent === ${JSON.stringify(copy.searchOverridden)}`,
        ),
      "real higher-priority override warning",
    )
    assert.equal(await settings.executeJavaScript("document.querySelector('#effective').textContent"), "searchkimi")
    assert.equal(
      await settings.executeJavaScript(
        "document.querySelector('#provider [data-slot=select-v2-value-text]').textContent",
      ),
      "Exa",
    )
    configEntries.pop()
    await settings.executeJavaScript("document.querySelector('#retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#effective').textContent === 'exa' && !document.querySelector('#status')?.textContent",
        ),
      "saved selection after removing fixture override",
    )
    assert.equal(await settings.executeJavaScript("document.querySelector('#fetch-effective').textContent"), "Exa")
    console.info("Electron fixture: independent search and web fetch settings saved")

    first.win.show()
    await assert.rejects(
      () =>
        settings.executeJavaScript(
          "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'set',input:'deepseek'})",
        ),
      /input/,
    )
    assert.deepEqual(changes, ["exa"])
    await assert.rejects(
      () => settings.executeJavaScript("fetch('http://127.0.0.1:1/api/config')"),
      /fetch|Content Security/i,
    )
    for (const input of [null, {}, { mode: "unknown" }, { mode: "manual", url: 42, bypass: "" }]) {
      await assert.rejects(
        () =>
          settings.executeJavaScript(
            `window.fixtureRpc('PluginCall', ${JSON.stringify({ ipc: "sigmaagents.settings", method: "setProxy", input })})`,
          ),
        /input/,
      )
    }
    malformed = true
    await assert.rejects(
      () => settings.executeJavaScript("window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'get'})"),
      /failed/,
    )
    malformed = false

    for (const cancel of ["caller", "provider"]) {
      const waiting = Promise.withResolvers<void>()
      const before = requests
      const disconnected = aborted
      pending = waiting.promise
      await settings.executeJavaScript(`
        window.fixtureAbort = new AbortController();
        window.fixturePending = window.fixtureRpc('PluginCall', {ipc:'sigmaagents.settings',method:'get'}, window.fixtureAbort.signal)
          .then(() => 'resolved', error => error.message);
        undefined;
      `)
      await until(async () => requests > before, "settings HTTP request admitted")
      if (cancel === "caller") await settings.executeJavaScript("window.fixtureAbort.abort()")
      if (cancel === "provider") await pluginHost.reload("sigmaagents")
      assert.notEqual(await settings.executeJavaScript("window.fixturePending"), "resolved")
      await until(async () => aborted > disconnected, "cancelled settings HTTP connection")
      pending = undefined
      waiting.resolve()
    }
    await until(
      () =>
        settings.executeJavaScript(
          "!document.querySelector('#proxy-mode [data-component=select-v2]').hasAttribute('data-disabled')",
        ),
      "proxy draft ready after reload",
    )
    await openSelect(settings, "#proxy-mode [data-component=select-v2]")
    await settings.executeJavaScript(
      `[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(copy.proxyManual)}).click()`,
    )
    await settings.executeJavaScript(`{
      const proxy = document.querySelector('#proxy-url');
      proxy.value = 'http://draft.example:7890';
      proxy.dispatchEvent(new Event('input', {bubbles:true}));
      const token = document.querySelector('#nexus-native-token');
      token.value = 'unsaved-secret';
      token.dispatchEvent(new Event('input', {bubbles:true}));
    }`)
    assert.equal(
      await settings.executeJavaScript("document.querySelector('#proxy-retry').disabled"),
      false,
      "an unsaved draft must remain retryable",
    )
    settingsHost.proxy = undefined
    await settings.executeJavaScript("document.querySelector('#proxy-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#proxy-status')?.textContent === ${JSON.stringify(copy.proxyUnavailable)}`,
        ),
      "proxy unavailable with a retained draft",
    )
    settingsHost.proxy = proxyHost
    await settings.executeJavaScript("document.querySelector('#proxy-retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "!document.querySelector('#proxy-url').disabled && document.querySelector('#proxy-url').value === 'http://draft.example:7890'",
        ),
      "proxy retry preserves edits and recovers its capability",
    )
    const closing = Promise.withResolvers<void>()
    const beforeClose = requests
    const disconnected = aborted
    pending = closing.promise
    await settings.executeJavaScript("document.querySelector('#retry').click()")
    await until(async () => requests > beforeClose, "settings read before closing page")
    await settings.executeJavaScript("document.querySelector('.settings-back').click()")
    await until(async () => aborted > disconnected, "page disposal cancels its request")
    pending = undefined
    closing.resolve()
    await first.bar.executeJavaScript("document.querySelector('#settings').click()")
    await chooseSigmaSettings()
    await until(
      () => settings.executeJavaScript("!(document.querySelector('#save')?.disabled ?? true)"),
      "settings reopen after cancelled read",
    )
    await until(
      () => settings.executeJavaScript("document.querySelector('#proxy-url')?.value === 'http://draft.example:7890'"),
      "non-secret draft survives closing settings",
    )
    assert.equal(await settings.executeJavaScript("document.querySelector('#nexus-native-token').value"), "")
    await settings.executeJavaScript(`{
      const input = document.querySelector('#proxy-url');
      input.value = 'socks5://localhost:1080';
      input.dispatchEvent(new Event('input', {bubbles:true}));
      document.querySelector('#proxy-save').click();
    }`)
    await until(
      () =>
        settings.executeJavaScript(
          `document.querySelector('#proxy-status')?.textContent === ${JSON.stringify(copy.proxyInvalid)} && !document.querySelector('#proxy-url').disabled`,
        ),
      "invalid proxy stays editable",
    )

    await openSelect(settings, "#proxy-mode [data-component=select-v2]")
    await settings.executeJavaScript(
      `[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(copy.proxyDefault)}).click()`,
    )
    await settings.executeJavaScript("document.querySelector('#proxy-save').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#proxy-save').disabled && !document.querySelector('#proxy-retry').disabled",
        ),
      "proxy draft reset",
    )
    await settings.executeJavaScript("document.querySelector('button[data-value=general]').click()")
    assert.equal(first.shell.active(), first.shell.primary)
    assert.equal(first.shell.contentView!.getVisible(), true)
    assert(site.isDestroyed())
    await until(generalSettings, "original OpenCode settings content")
    const screenshot = await capture(first.shell.primary)
    assert.equal(screenshot.isEmpty(), false)
    if (screenshots) await writeFile(join(screenshots, "opencode-settings.png"), screenshot.toPNG())
    console.info("Electron fixture: original OpenCode settings rendered through production IPC")
    await settings.executeJavaScript(`{
      const input = document.querySelector('.settings-search input');
      input.value = 'Network proxy';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }`)
    await until(
      () => settings.executeJavaScript("Boolean(document.querySelector('[data-setting-target=sigma-proxy]'))"),
      "SigmaAgents proxy indexed by original settings search",
    )
    await settings.executeJavaScript("document.querySelector('[data-setting-target=sigma-proxy]').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "Boolean(document.querySelector('.sigma-settings [data-action=sigma-proxy]')?.checkVisibility() && [...document.querySelectorAll('.settings, .settings-panel:not([hidden])')].some(element => element.scrollTop > 0))",
        ),
      "settings search reveals the proxy section",
    )
    await settings.executeJavaScript(`{
      const input = document.querySelector('.settings-search input');
      input.value = '';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }`)
    await until(
      () => settings.executeJavaScript("Boolean(document.querySelector('button[data-value=general]'))"),
      "settings navigation after clearing search",
    )
    await settings.executeJavaScript("document.querySelector('button[data-value=general]').click()")
    await until(generalSettings, "return from settings search")
    for (const tab of ["opencode", "site"]) {
      await first.shell.primary.executeJavaScript(
        "[...document.querySelectorAll('[data-testid=settings-screen] button')].find(button => button.textContent.trim() === 'Back to app').click()",
      )
      await until(
        () => first.shell.primary.executeJavaScript("!document.querySelector('[data-testid=settings-screen]')"),
        "return to app",
      )
      await first.bar.executeJavaScript(`window.desktopTabs.select('${tab}')`)
      const before = settingsCalls.length
      await first.bar.executeJavaScript(
        "document.querySelector('#settings').click(); window.desktopTabs.action('subscribe')",
      )
      assert.equal(first.shell.active(), settings)
      await until(generalSettings, "gear reopens General")
      assert.equal(first.shell.contentView!.getVisible(), true)
      assert.deepEqual(methodsSince(before), [])
    }
    console.info("Electron fixture: gear opens General from OpenCode and web tabs without loading SigmaAgents forms")
    for (const language of [
      {
        locale: "zh",
        lang: "zh-Hans",
        label: "简体中文",
        back: "返回应用",
        title: "SigmaAgents 设置",
        description: "选择全局搜索服务提供商。项目配置和托管配置可以覆盖此偏好设置。",
        credentials: "请在 OpenCode 设置中管理搜索凭据。搜索失败时会显示所选提供商的错误。",
        labels: ["搜索服务提供商", "保存", "重试", "当前提供商", "用户配置", "生效配置"],
        loading: "正在加载搜索设置…",
        saving: "正在保存搜索设置…",
        saved: "已保存。新的搜索将使用此偏好设置，除非其他配置将其覆盖。",
        overridden: "已保存，但目前有其他配置覆盖了此偏好设置。",
        failed: "无法加载或保存搜索设置。请检查服务和用户配置，然后重试。",
        empty: "尚未注册支持的搜索服务提供商。",
      },
      {
        locale: "en",
        lang: "en",
        label: "English",
        back: "Back to app",
        title: "SigmaAgents settings",
        description:
          "Choose the global search provider. Project and managed configuration can override this preference.",
        credentials:
          "Manage search credentials in OpenCode settings. A failed search reports the selected provider’s error.",
        labels: [
          "Search provider",
          "Save",
          "Retry",
          "Current provider",
          "User configuration",
          "Effective configuration",
        ],
        loading: "Loading search settings…",
        saving: "Saving search settings…",
        saved: "Saved. New searches use this preference unless another configuration overrides it.",
        overridden: "Saved, but another configuration currently overrides this preference.",
        failed: "Could not load or save search settings. Check the service and your user configuration, then retry.",
        empty: "No supported search providers are registered.",
      },
    ]) {
      await first.shell.primary.executeJavaScript(
        "document.querySelector('[data-action=settings-language] [data-component=select-v2]').focus()",
      )
      first.shell.primary.sendInputEvent({ type: "keyDown", keyCode: "Space" })
      first.shell.primary.sendInputEvent({ type: "keyUp", keyCode: "Space" })
      await until(
        () => first.shell.primary.executeJavaScript("Boolean(document.querySelector('[role=option]'))"),
        "existing language picker",
      )
      await first.shell.primary.executeJavaScript(
        `[...document.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(language.label)}).click()`,
      )
      await until(
        async () =>
          (await first.shell.primary.executeJavaScript("document.documentElement.lang")) === language.lang &&
          JSON.parse(storage.get("opencode.global.dat", "language") ?? "{}").locale === language.locale,
        "language selected and persisted through production storage RPC",
      )
      await first.shell.primary.executeJavaScript(
        `[...document.querySelectorAll('[data-testid=settings-screen] button')].find(button => button.textContent.trim() === ${JSON.stringify(language.back)}).click()`,
      )
      const loading = Promise.withResolvers<void>()
      pending = loading.promise
      await first.bar.executeJavaScript("document.querySelector('#settings').click()")
      await chooseSigmaSettings()
      await until(
        () =>
          settings.executeJavaScript(
            `document.querySelector('#status')?.textContent === ${JSON.stringify(language.loading)}`,
          ),
        "localized loading status after switching the existing language setting",
      )
      loading.resolve()
      pending = undefined
      await until(
        () => settings.executeJavaScript("!(document.querySelector('#save')?.disabled ?? true)"),
        "localized settings loaded",
      )
      assert.equal(await settings.executeJavaScript("document.documentElement.lang"), language.lang)
      assert.equal(
        await settings.executeJavaScript("document.querySelector('.settings-tab-title').textContent"),
        language.title,
      )
      assert.equal(
        await settings.executeJavaScript(
          "document.querySelector('.sigma-settings section[aria-label] .settings-section-title').textContent",
        ),
        language.locale === "zh" ? "网络代理" : "Network proxy",
      )
      assert.equal(
        await settings.executeJavaScript("document.querySelector('label[for=nexus-native-token]').textContent"),
        language.locale === "zh" ? "此 Nexus 地址的人类成员令牌" : "Human member token for this Nexus URL",
      )
      assert.equal(
        await settings.executeJavaScript("document.querySelector('#fetch-title').textContent"),
        language.locale === "zh" ? "网页抓取提供商" : "Web fetch provider",
      )
      assert.deepEqual(
        await settings.executeJavaScript(
          "[document.querySelector('#search-title'),document.querySelector('#save'),document.querySelector('#retry'),...document.querySelector('[data-action=sigma-search]').parentElement.querySelectorAll('[data-component=settings-row]:not([data-action]) [data-slot=settings-row-title]')].map(element => element.textContent)",
        ),
        language.labels,
      )
      assert.equal(
        await settings.executeJavaScript(
          "document.getElementById(document.querySelector('#provider').getAttribute('aria-labelledby')).textContent",
        ),
        language.labels[0],
      )
      assert.equal(
        await settings.executeJavaScript(
          "document.getElementById(document.querySelector('#provider').getAttribute('aria-describedby')).textContent",
        ),
        language.description,
      )
      for (const [control, title] of [
        ["provider", "search-title"],
        ["fetch-provider", "fetch-title"],
        ["image-model", "image-title"],
        ["proxy-mode", "proxy-mode-title"],
      ]) {
        const select = JSON.stringify(`#${control} [data-component=select-v2]`)
        const heading = JSON.stringify(`#${title}`)
        assert.equal(
          await settings.executeJavaScript(`document.querySelector(${select})?.getAttribute('aria-label')`),
          await settings.executeJavaScript(`document.querySelector(${heading}).textContent`),
          `${control} uses its localized settings title as its accessible name`,
        )
      }
      assert.equal(
        await settings.executeJavaScript("document.querySelector('#search-credentials').textContent"),
        language.credentials,
      )
      await openSelect(settings, "#provider [data-component=select-v2]")
      assert.deepEqual(
        await settings.executeJavaScript(
          "[...document.querySelectorAll('[role=option]')].map(option => option.textContent.trim())",
        ),
        ["Kimi", "Exa"],
      )
      settings.sendInputEvent({ type: "keyDown", keyCode: "Escape" })
      settings.sendInputEvent({ type: "keyUp", keyCode: "Escape" })
      await until(
        () =>
          settings.executeJavaScript(
            "!document.querySelector('#provider [data-component=select-v2]').hasAttribute('data-expanded')",
          ),
        "provider menu dismissed",
      )
      const saving = Promise.withResolvers<void>()
      pending = saving.promise
      await settings.executeJavaScript("document.querySelector('#save').click()")
      await until(
        () =>
          settings.executeJavaScript(
            `document.querySelector('#status')?.textContent === ${JSON.stringify(language.saving)}`,
          ),
        "localized saving status",
      )
      saving.resolve()
      pending = undefined
      await until(
        () =>
          settings.executeJavaScript(
            `document.querySelector('#status')?.textContent === ${JSON.stringify(language.saved)}`,
          ),
        "localized success status",
      )
      configEntries.push({
        type: "document",
        path: "/fixture/managed/opencode.jsonc",
        info: { websearch: { provider: "searchkimi" } },
      })
      await settings.executeJavaScript("document.querySelector('#retry').click()")
      await until(
        () =>
          settings.executeJavaScript(
            `document.querySelector('#status')?.textContent === ${JSON.stringify(language.overridden)}`,
          ),
        "localized override warning",
      )
      configEntries.pop()
      failure = true
      await settings.executeJavaScript("document.querySelector('#retry').click()")
      await until(
        () =>
          settings.executeJavaScript(
            `document.querySelector('#status')?.textContent === ${JSON.stringify(language.failed)}`,
          ),
        "localized error status",
      )
      failure = false
      empty = true
      await settings.executeJavaScript("document.querySelector('#retry').click()")
      await until(
        () =>
          settings.executeJavaScript(
            `document.querySelector('#status')?.textContent === ${JSON.stringify(language.empty)}`,
          ),
        "localized empty status",
      )
      assert.equal(await settings.executeJavaScript("(document.querySelector('#save')?.disabled ?? true)"), true)
      empty = false
      await settings.executeJavaScript("document.querySelector('#retry').click()")
      await until(
        () => settings.executeJavaScript("!(document.querySelector('#save')?.disabled ?? true)"),
        "settings retry recovery",
      )

      for (const [width, theme] of [
        [1000, "light"],
        [420, "light"],
        [1000, "dark"],
        [420, "dark"],
      ] as const) {
        // Drive the real theme provider through its persisted-preference boundary in this isolated profile.
        await settings.executeJavaScript(`
          localStorage.setItem('opencode-color-scheme', ${JSON.stringify(theme)});
          window.dispatchEvent(new StorageEvent('storage', {key: 'opencode-color-scheme', newValue: ${JSON.stringify(theme)}}));
        `)
        await until(
          () => first.bar.executeJavaScript(`document.documentElement.style.colorScheme === ${JSON.stringify(theme)}`),
          "rail theme follows primary",
        )
        first.win.setSize(width, 700)
        await until(
          async () =>
            (await settings.executeJavaScript("innerWidth")) === first.win.getContentBounds().width - 80 &&
            (await settings.executeJavaScript("getComputedStyle(document.documentElement).colorScheme")) === theme,
          "localized settings viewport and theme",
        )
        assert.equal(await settings.executeJavaScript("document.documentElement.scrollWidth <= innerWidth"), true)
        assert.equal(
          await settings.executeJavaScript(
            `["provider", "fetch-provider", "fetch-file", "fetch-source", "proxy-mode", "proxy-url", "proxy-bypass", "nexus-native-token", "nexus-native-origin", "file", "source", "nexus-native-directory"].every(id => {
              const row = document.getElementById(id)?.closest('[data-component=settings-row]');
              return row && row.scrollWidth <= row.clientWidth;
            })`,
          ),
          true,
          "settings rows contain long paths and controls",
        )

        for (const section of ["sigma-search", "sigma-fetch", "sigma-proxy", "sigma-nexus"]) {
          await settings.executeJavaScript(
            `new Promise(resolve => {
              document.querySelector('[data-action=${section}]').closest('section').scrollIntoView({block: 'center', behavior: 'instant'});
              requestAnimationFrame(() => requestAnimationFrame(resolve));
            })`,
          )

          const screenshot = await capture(settings)

          assert.equal(screenshot.isEmpty(), false)

          if (screenshots)
            await writeFile(
              join(screenshots, `${section}-${language.locale}-${theme}-${width - 80}.png`),
              screenshot.toPNG(),
            )
        }
      }

      await settings.executeJavaScript("document.querySelector('button[data-value=general]').click()")
      await until(
        () =>
          first.shell.primary.executeJavaScript(
            "Boolean(document.querySelector('[data-testid=settings-screen]')?.checkVisibility())",
          ),
        "existing settings for the next language",
      )
    }
    console.info(
      "Electron fixture: English/Chinese settings, real language picker, loading/saving/success/override/error/empty/retry and narrow/wide layouts passed",
    )
    // Keep the window visible: the image-saving checks below send native pointer events.
    await first.bar.executeJavaScript("window.desktopTabs.select('site')")
    await loaded(first.shell.active())
    assert.equal(first.shell.active().getURL(), origin + "/page2")
    await first.bar.executeJavaScript("window.desktopTabs.select('7777')")
    const legacy = first.shell.active()
    await loaded(legacy)
    assert.equal(legacy.getURL(), origin + "/legacy/index.html")
    assert.deepEqual(extension.rendererData!(legacy), {
      localAgent: "7777",
      welcomeText: "First agent",
      storageKeys: { sessionID: "first.session", sessionDirectory: "first.directory", promptDraft: "first.draft" },
      suggestedQuestions: ["First question"],
    })
    await first.bar.executeJavaScript("window.desktopTabs.select('plm-meeting')")
    const meeting = first.shell.active()
    await loaded(meeting)
    assert(legacy.isDestroyed())
    assert.equal(meeting.getURL(), origin + "/meeting/index.html")
    assert.deepEqual(first.renderers.at(-1), {
      id: "plm-meeting",
      html: "sigma-agents/plm-meeting.html",
      devHtml: "index.html",
      devURL: origin + "/meeting/",
    })
    assert.deepEqual(extension.rendererData!(meeting), {
      localAgent: "plm-meeting",
      welcomeText: "Meeting agent",
      storageKeys: {
        sessionID: "meeting.session",
        sessionDirectory: "meeting.directory",
        promptDraft: "meeting.draft",
      },
      suggestedQuestions: ["Meeting question"],
    })
    await first.bar.executeJavaScript("window.desktopTabs.select('local-two')")
    const local = first.shell.active()
    await loaded(local)
    assert(meeting.isDestroyed())
    assert.equal(await local.executeJavaScript("document.title"), "Local Two")
    for (const method of ["get", "getFetch", "setFetch", "getImage", "setImage", "setProxy", "restart"])
      await assert.rejects(
        () =>
          local.executeJavaScript(
            `window.fixtureRpc('PluginCall',${JSON.stringify({ ipc: "sigmaagents.settings", method, input: { mode: "direct" } })})`,
          ),
        /plugin.caller.invalid/,
      )
    await verifyImageSaving(local, first.win, first.saves)
    assert.equal(first.renderers.at(-1)!.devURL, false)
    assert.equal(first.colors.at(-1), "#123456")
    assert.deepEqual(extension.rendererData!(local), {
      localAgent: "second-agent",
      welcomeText: "Second agent",
      storageKeys: { sessionID: "second.session", sessionDirectory: "second.directory", promptDraft: "second.draft" },
      suggestedQuestions: ["Second question"],
    })
    delete process.env.ELECTRON_7777_RENDERER_URL
    delete process.env.ELECTRON_PLM_MEETING_RENDERER_URL
    await first.bar.executeJavaScript("window.desktopTabs.select('7777')")
    assert.notEqual(first.shell.active(), legacy)
    await loaded(first.shell.active())
    assert.equal(extension.rendererData!(first.shell.active()).localAgent, "7777")
    assert.equal(first.shell.active().getURL(), "oc://renderer/sigma-agents/7777.html")
    await until(
      () =>
        first.shell
          .active()
          .executeJavaScript("Boolean(document.querySelector('[data-slot=session-message-scroller]'))"),
      "packaged 7777 renderer initialized",
    )
    await first.bar.executeJavaScript("window.desktopTabs.select('plm-meeting')")
    await loaded(first.shell.active())
    assert.notEqual(first.shell.active(), meeting)
    assert.equal(first.shell.active().getURL(), "oc://renderer/sigma-agents/plm-meeting.html")
    await until(
      () =>
        first.shell
          .active()
          .executeJavaScript(
            "Boolean(document.querySelector('.session-workspace [data-slot=session-message-scroller]'))",
          ),
      "packaged PLM meeting workspace initialized",
    )
    assert.equal(extension.rendererData!(first.shell.active()).localAgent, "plm-meeting")
    assert.deepEqual(extension.rendererData!(first.shell.active()).storageKeys, {
      sessionID: "meeting.session",
      sessionDirectory: "meeting.directory",
      promptDraft: "meeting.draft",
    })

    await verifyRetainedAgent(first.bar, first.shell.active)
    await settings.executeJavaScript(
      `window.fixtureRpc('PluginCall', ${JSON.stringify({
        ipc: "sigmaagents.settings",
        method: "pairNative",
        input: {
          origin: nexusBackend.origin,
          directory,
          model: "fixture/model",
          workspace: "workspace",
          token: "member-fixture",
        },
      })})`,
    )
    await first.bar.executeJavaScript("window.desktopTabs.select('nexus-retained')")
    const retained = first.shell.active()
    const nexusProtocol = retained.session.protocol
    await loaded(retained)
    const retainedRoot = first.win.contentView.children.find((root) =>
      root.children.some((view) => view instanceof WebContentsView && view.webContents === retained),
    )
    assert(retainedRoot)
    assert(retainedRoot.getVisible())
    await first.bar.executeJavaScript("window.desktopTabs.select('nexus-ui')")
    const nexus = first.shell.active()
    await loaded(nexus)
    assert.equal(nexus.getURL().split("#")[0], "oc://renderer/sigma-agents/nexus-ui.html")
    await until(
      () => nexus.executeJavaScript("Boolean(document.querySelector('[data-slot=session-header]'))"),
      "Nexus conversation UI mounted",
    )
    const connection = await nexus.executeJavaScript(`fetch('/api/7777/connection').then(async (response) => ({
      status: response.status, body: await response.json(),
    }))`)
    assert.equal(connection.status, 200)
    assert.equal(connection.body.workspace, "Fixture workspace")
    assert.equal(await nexus.executeJavaScript("typeof window.electron"), "undefined")
    assert(!JSON.stringify(connection).includes("member-fixture"))
    assert.equal(await nexus.executeJavaScript("typeof window.nexusBrowser.command"), "function")

    await until(async () => nexusBrowser.attached(), "Nexus owns a Browser attachment")
    assert(nexusBrowser.subscribed(), "The Browser attachment subscribes only to Browser control events")
    const browserURL = origin + "/nexus-browser-page"
    assert.equal((await nexusBrowser.open(browserURL)).type, "success")
    const nexusRoot = first.win.contentView.children.find((root) =>
      root.children.some((view) => view instanceof WebContentsView && view.webContents === nexus),
    )
    assert(nexusRoot)
    assert(nexusRoot.getVisible())
    assert.equal(retainedRoot.getVisible(), false)
    const originalSize = first.win.getSize()
    first.win.setSize(originalSize[0]! - 40, originalSize[1]! - 30)
    await until(
      async () => retainedRoot.getBounds().width === first.win.getContentBounds().width - 80,
      "hidden Nexus root resized",
    )
    assert.deepEqual(nexusRoot.getBounds(), retainedRoot.getBounds())
    await retained.executeJavaScript("window.nexusBrowser.layout(null)")
    first.win.setSize(originalSize[0]!, originalSize[1]!)
    const page = await until(
      async () =>
        nexusRoot.children.find(
          (view) => view instanceof WebContentsView && view.webContents.getURL() === browserURL && view.getVisible(),
        ),
      "Nexus shows the native browser page",
    )
    assert(page instanceof WebContentsView)
    const browserPage = page.webContents
    assert.equal(
      await browserPage.executeJavaScript("document.querySelector('h1').textContent"),
      "Native Nexus Browser page",
    )
    await until(
      () =>
        nexus.executeJavaScript(
          "document.querySelector('#nexus-browser-pane button[aria-pressed=true]')?.textContent.includes('Nexus Browser fixture')",
        ),
      "Nexus shows the active Browser tab",
    )
    assert.equal(await browserPage.executeJavaScript("typeof window.nexusBrowser"), "undefined")
    await nexus.executeJavaScript(
      "document.querySelector('#nexus-browser-pane button[aria-label=\"Close Browser pane\"]').click()",
    )
    await until(async () => !page.getVisible(), "native browser page hides with the pane")
    await nexus.executeJavaScript("document.querySelector('button[aria-controls=nexus-browser-pane]').click()")
    await until(async () => page.getVisible(), "native browser page reopens with the pane")

    nexusBrowser.disconnect()
    await until(
      () =>
        nexus.executeJavaScript(
          "document.querySelector('#nexus-browser-pane')?.textContent.includes('The desktop Browser is disconnected.')",
        ),
      "Nexus reports the Browser connection loss after navigation",
    )
    await until(async () => browserPage.isDestroyed(), "Nexus releases the disconnected Browser page")
    await nexus.executeJavaScript(
      "[...document.querySelectorAll('#nexus-browser-pane button')].find(button => button.textContent === 'Reconnect Browser').click()",
    )
    const restored = await until(
      async () =>
        nexusRoot.children.find(
          (view) => view instanceof WebContentsView && view.webContents.getURL() === browserURL && view.getVisible(),
        ),
      "Nexus restores the native Browser page after reconnecting",
    )
    assert(restored instanceof WebContentsView)
    const restoredPage = restored.webContents
    assert.equal(
      await restoredPage.executeJavaScript("document.querySelector('h1')?.textContent"),
      "Native Nexus Browser page",
    )

    await settings.executeJavaScript(
      "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'disconnectNative'})",
    )
    await until(
      () => first.bar.executeJavaScript("!document.querySelector('#tabs button[title=\"Nexus UI\"]')"),
      "Nexus button hidden after reset",
    )
    assert.equal(first.shell.active(), nexus)
    assert.equal(nexus.isDestroyed(), false)
    assert.equal(await nexus.executeJavaScript("fetch('/api/7777/connection').then(response => response.status)"), 503)
    await nexus.executeJavaScript("localStorage.setItem('draft', 'Nexus draft')")
    await first.bar.executeJavaScript("window.desktopTabs.select('nexus-retained')")
    assert.equal(first.shell.active(), retained)
    assert(retainedRoot.getVisible())
    assert(!first.win.contentView.children.includes(nexusRoot))
    for (const id of ["7777", "plm-meeting"]) {
      await first.bar.executeJavaScript(`window.desktopTabs.select('${id}')`)
      await loaded(first.shell.active())
      assert.equal(await first.shell.active().executeJavaScript("localStorage.getItem('draft')"), null)
    }
    assert(nexus.isDestroyed())
    assert(nexusProtocol.isProtocolHandled("oc"), "the retained Nexus tab still owns the shared protocol")
    await until(
      async () => !nexusBrowser.attached() && restoredPage.isDestroyed(),
      "Nexus Browser detaches with the tab",
    )
    console.info("Nexus Browser pane: attachment, navigation, visibility, reconnect, and teardown passed")
    await first.bar.executeJavaScript("window.desktopTabs.select('nexus-ui')")
    await loaded(first.shell.active())
    assert.equal(await first.shell.active().executeJavaScript("localStorage.getItem('draft')"), "Nexus draft")
    await first.bar.executeJavaScript("window.desktopTabs.select('local-two')")
    assert.equal(first.shell.active(), local)
    await first.bar.executeJavaScript("window.desktopTabs.select('site')")
    await loaded(first.shell.active())
    const second = create("second")
    await loaded(second.bar)
    await second.bar.executeJavaScript("window.desktopTabs.select('other')")
    await loaded(second.shell.active())
    assert.equal(
      (await second.shell.active().executeJavaScript("window.api.awaitInitialization()")).password,
      undefined,
    )
    const stranger = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: join(directory, "external-tab.cjs"),
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
      },
    })
    await stranger.loadURL(origin)
    await assert.rejects(
      () => stranger.webContents.executeJavaScript("window.api.awaitInitialization()"),
      /Invalid desktop tab sender/,
    )
    const rogue = new BrowserWindow({
      show: false,
      webPreferences: { preload: join(directory, "index.cjs"), sandbox: true, contextIsolation: true },
    })
    rendererBridge.bind(rogue.webContents)
    await rogue.loadURL(origin)
    await assert.rejects(
      () =>
        rogue.webContents.executeJavaScript(
          "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'set',input:'exa'})",
        ),
      /plugin.caller.invalid/,
    )
    await assert.rejects(
      () =>
        rogue.webContents.executeJavaScript(
          "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'getNexus'})",
        ),
      /plugin.caller.invalid/,
    )
    await assert.rejects(
      () =>
        rogue.webContents.executeJavaScript(
          "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'direct'}})",
        ),
      /plugin.caller.invalid/,
    )
    rogue.destroy()
    await settings.loadURL("data:text/html,<body>Untrusted settings</body>")
    await assert.rejects(
      () => settings.executeJavaScript("window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'get'})"),
      /plugin.caller.invalid/,
    )
    await assert.rejects(
      () =>
        settings.executeJavaScript(
          "window.fixtureRpc('PluginCall',{ipc:'sigmaagents.settings',method:'setProxy',input:{mode:'direct'}})",
        ),
      /plugin.caller.invalid/,
    )
    const connectionGate = Promise.withResolvers<void>()
    const initialization = Promise.withResolvers<{ result: Promise<unknown> }>()
    pendingSiteInitialization = {
      connection: connectionGate.promise,
      observe: (result) => initialization.resolve({ result }),
    }
    const departingSite = first.shell.active()

    try {
      // Observe the handler in main because Chromium discards the page's pending IPC on navigation.
      await departingSite.executeJavaScript("void window.api.awaitInitialization().catch(() => {})")
      const { result } = await initialization.promise
      const rejected = assert.rejects(result, /Invalid desktop tab (sender|origin)/)

      await departingSite.loadURL("data:text/html,<body>Untrusted</body>")
      connectionGate.resolve()
      await rejected
    } finally {
      pendingSiteInitialization = undefined
      connectionGate.resolve()
    }
    await assert.rejects(
      () => first.shell.active().executeJavaScript("window.api.awaitInitialization()"),
      /Invalid desktop tab origin/,
    )
    await first.bar.executeJavaScript("window.desktopTabs.action('login')")
    assert.equal(commands.at(-1), "sso.login")
    await assert.rejects(
      () => first.shell.primary.executeJavaScript("window.desktopTabAccount.signIn({ username: 'fixture' })"),
      /Invalid account request/,
    )
    assert.equal(await first.shell.primary.executeJavaScript("window.desktopTabAccount.currentUser()"), null)
    assert.equal(await extension.request!(first.shell.primary, "account.current-user"), null)
    let stopped = false
    await extension.beforeQuit!({
      async stopService() {
        stopped = true
      },
    })
    assert(stopped)
    const registrations: ServerResponse[] = []
    holdBrowserSession = (response) => {
      registrations.push(response)
    }
    await second.bar.executeJavaScript("window.desktopTabs.select('nexus-ui')")
    const registering = second.shell.active()
    await loaded(registering)
    await registering.executeJavaScript("void window.nexusBrowser.refresh()")
    const sessionRead = await until(async () => registrations[0], "Browser registration pending before its tab closes")
    const discoveries: ServerResponse[] = []
    holdDiscovery = (response) => {
      discoveries.push(response)
    }
    await retained.executeJavaScript(
      "void Promise.all([window.nexusBrowser.refresh(), window.nexusBrowser.refresh()]); window.nexusBrowser.layout(null)",
    )
    await until(async () => discoveries.length > 0, "discovery pending before the retained tab closes")
    const closed = Promise.all(
      [...first.contents, ...second.contents]
        .filter((contents) => !contents.isDestroyed())
        .map((contents) => new Promise<void>((resolve) => contents.once("destroyed", resolve))),
    )
    first.shell.dispose()
    second.shell.dispose()
    await closed
    assert(first.shell.primary.isDestroyed())
    assert(local.isDestroyed())
    assert(retained.isDestroyed())
    assert(!nexusProtocol.isProtocolHandled("oc"), "the last Nexus tab releases the shared protocol")
    await until(async () => discoveries.every((response) => response.destroyed), "closing the tab cancels discovery")
    await until(async () => sessionRead.destroyed, "closing the tab cancels pending Browser registration")
    assert.equal(discoveries.length, 1)
    assert(!first.win.contentView.children.includes(retainedRoot))
    assert(first.bar.isDestroyed())
    first.win.destroy()
    second.win.destroy()
    stranger.destroy()
    console.log(
      "Electron smoke passed: UI, mixed local/web agents, independent dev/bundled renderers, image saving, release/restore, initialization, multi-window isolation, sender/origin checks, login action, disposal",
    )
    await finish(0)
  } catch (error) {
    console.error(error)
    console.error(
      await Promise.allSettled(
        webContents
          .getAllWebContents()
          .filter((contents) => !contents.isDestroyed() && contents.getURL())
          .map(async (contents) => ({
            url: contents.getURL(),
            text: await contents.executeJavaScript("document.body.innerText.slice(0, 1200)"),
          })),
      ),
    )
    await finish(1)
  }

  function finish(code: number) {
    return (finishing ??= cleanup(code))
  }

  async function cleanup(code: number) {
    clearTimeout(timeout)
    await pluginHost.stop()
    await rendererBridge.dispose()
    // WebContentsView owns native V8 handles independently of its BrowserWindow. Close every
    // fixture renderer before quitting, including when a pending smoke assertion times out.
    await Promise.all(
      webContents.getAllWebContents().map(
        (contents) =>
          new Promise<void>((resolve) => {
            contents.once("destroyed", resolve)
            contents.close({ waitForBeforeUnload: false })
          }),
      ),
    )
    BrowserWindow.getAllWindows().forEach((win) => win.destroy())
    storage.close()
    nexusBackend.close()
    database.close()
    await api.dispose()
    server.closeAllConnections()
    server.close()
    app.exit(exceptions.length ? 1 : code)
  }
}

async function verifyProxyNetwork() {
  const cert = await readFile(join(directory, "proxy-cert.pem"), "utf8")
  const fixture = await proxyFixture({ cert, key: await readFile(join(directory, "proxy-key.pem"), "utf8") })

  try {
    for (const url of [fixture.httpProxy, fixture.httpsProxy]) {
      const browser = session.fromPartition(`proxy-${randomBytes(8).toString("hex")}`)
      browser.setCertificateVerifyProc((request, callback) =>
        callback(request.certificate.data.trim() === cert.trim() ? 0 : -3),
      )
      const settings = { mode: "manual", url, bypass: "" } as const
      const prepare = createSessionProxy(getSessionProxyConfig(settings, getProxyEnvironment(settings, {})))
      await prepare(browser)
      const view = new WebContentsView({ webPreferences: { session: browser, sandbox: true, contextIsolation: true } })

      try {
        for (const origin of [fixture.httpTarget, fixture.httpsTarget]) {
          assert.equal(await (await browser.fetch(origin + "/session")).text(), "/session")
          await view.webContents.loadURL(origin + "/view")
          assert.equal(await view.webContents.executeJavaScript("document.body.textContent"), "/view")
        }
        const count = fixture.requests.length
        assert.equal(await (await browser.fetch(fixture.local + "/local")).text(), "/local")
        assert.equal(fixture.requests.length, count)
        await browser.setProxy({ mode: "direct" })
        await browser.closeAllConnections()
      } finally {
        view.webContents.close()
      }
    }
    await fixture.stopHttpProxy()
    const browser = session.fromPartition(`proxy-failure-${randomBytes(8).toString("hex")}`)
    const settings = { mode: "manual", url: fixture.httpProxy, bypass: "" } as const
    await browser.setProxy(getSessionProxyConfig(settings, getProxyEnvironment(settings, {})))
    await assert.rejects(browser.fetch(fixture.httpTarget + "/unreachable"))
    assert.equal(await (await browser.fetch(fixture.local + "/repair")).text(), "/repair")
    console.info(
      "Electron HTTP/HTTPS proxies: session fetch, web views, CONNECT, loopback bypass and failure recovery passed",
    )
  } finally {
    await fixture.close()
  }
}

async function verifyImageSaving(contents: WebContents, win: BrowserWindow, saves: Promise<void>[]) {
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6XQAAAAASUVORK5CYII="
  const url = `data:image/png;base64,${image}`
  const blob = await contents.executeJavaScript(
    `URL.createObjectURL(new Blob([Uint8Array.from(atob(${JSON.stringify(image)}), c => c.charCodeAt(0))], {type: "image/png"}))`,
  )
  const popup = Menu.prototype.popup
  const saveDialog = dialog.showSaveDialog
  const messageBox = dialog.showMessageBox
  const zoom = contents.getZoomFactor()
  const menus: Menu[] = []

  // Capture the real menu so native popups never interrupt the fixture or the user's desktop.
  Menu.prototype.popup = function () {
    menus.push(this)
  }

  try {
    const large = nativeImage.createFromBitmap(randomBytes(1024 * 1024 * 4), { width: 1024, height: 1024 })
    const png = large.toPNG()
    const jpeg = large.toJPEG(80)
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="M0 0h10v10z"/></svg>',
    )

    assert(png.length > 2 * 1024 * 1024)
    for (const item of [
      { name: "large", url: `data:image/png;base64,${png.toString("base64")}`, bytes: png, extension: "png" },
      {
        name: "large-zoomed",
        url: `data:image/png;base64,${png.toString("base64")}`,
        bytes: png,
        extension: "png",
        zoom: 1.5,
      },
      { name: "jpeg", url: `data:image/jpeg;base64,${jpeg.toString("base64")}`, bytes: jpeg, extension: "jpg" },
      {
        name: "encoded",
        url: `data:image/svg+xml,${encodeURIComponent(svg.toString())}`,
        bytes: svg,
        extension: "svg",
      },
      { name: "cancel", url, bytes: Buffer.from(image, "base64"), extension: "png", cancel: true },
      { name: "write-error", url, bytes: Buffer.from(image, "base64"), extension: "png", error: true },
      { name: "repeat", url, bytes: Buffer.from(image, "base64"), extension: "png" },
    ]) {
      const path = join(directory, item.error ? "missing/image.png" : `${item.name}.${item.extension}`)
      const dialogs: string[] = []
      const errors: string[] = []

      if (item.cancel) await writeFile(path, "keep existing file")

      // Only replace the native UI boundary. The menu action decodes and writes the real file.
      dialog.showSaveDialog = async (...args: [BaseWindow, SaveDialogOptions] | [SaveDialogOptions]) => {
        assert.equal(args[0], win)
        const options = args[1]

        assert(options)
        assert.equal(options.defaultPath, join(app.getPath("downloads"), `image.${item.extension}`))
        dialogs.push(path)
        return { canceled: item.cancel ?? false, filePath: path }
      }
      dialog.showMessageBox = async (...args: [BaseWindow, MessageBoxOptions] | [MessageBoxOptions]) => {
        assert.equal(args[0], win)
        const options = args[1]

        assert(options)
        assert.equal(options.type, "error")
        errors.push(options.detail ?? "")
        return { response: 0, checkboxChecked: false }
      }
      contents.setZoomFactor(item.zoom ?? 1)
      await contents.executeJavaScript(`(async () => {
        const image = document.getElementById("save-image-fixture") ?? document.body.appendChild(document.createElement("img"))
        image.id = "save-image-fixture"
        image.style.cssText = "position:fixed;left:120px;top:80px;width:100px;height:100px;z-index:2147483647"
        image.src = ${JSON.stringify(item.url)}
        await image.decode()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })()`)
      const context = new Promise<ContextMenuParams>((resolve) => {
        contents.once("context-menu", (_event, parameters) => resolve(parameters))
      })

      const point = { x: 150 * (item.zoom ?? 1), y: 110 * (item.zoom ?? 1) }

      contents.sendInputEvent({ type: "mouseDown", button: "right", ...point, clickCount: 1 })
      contents.sendInputEvent({ type: "mouseUp", button: "right", ...point, clickCount: 1 })
      const parameters = await context

      assert.equal(parameters.mediaType, "image")

      // Exercise Chromium's real omission of oversized URLs; a synthetic context-menu event hides it.
      if (item.name.startsWith("large")) assert.equal(parameters.srcURL, "")
      const menu = menus.pop()

      assert(menu)
      assert(menu.getMenuItemById("copyImage"))
      const save = menu.getMenuItemById("saveImageAs")

      assert(save)
      const listeners = contents.session.listenerCount("will-download")

      save.click(undefined, undefined, {})
      const saving = saves.pop()

      assert(saving, "the context menu must use the host image writer")
      await saving
      assert.deepEqual(dialogs, [path])
      assert.equal(contents.session.listenerCount("will-download"), listeners)

      if (item.error) {
        assert.equal(errors.length, 1)
        assert.match(errors[0]!, /ENOENT/)
        await assert.rejects(readFile(path), { code: "ENOENT" })
        continue
      }

      assert.deepEqual(errors, [])
      assert.deepEqual(await readFile(path), item.cancel ? Buffer.from("keep existing file") : item.bytes)
    }

    dialog.showSaveDialog = saveDialog
    dialog.showMessageBox = messageBox

    for (const item of [
      { name: "blob", url: blob, cancel: false },
      { name: "blob-cancel", url: blob, cancel: true },
      { name: "blob-repeat", url: blob, cancel: false },
    ]) {
      contents.emit(
        "context-menu",
        {},
        {
          mediaType: "image",
          srcURL: item.url,
          x: 1,
          y: 1,
          selectionText: "",
          linkURL: "",
          isEditable: false,
          dictionarySuggestions: [],
          editFlags: {},
        },
      )
      const menu = menus.pop()

      assert(menu)
      assert(menu.getMenuItemById("copyImage"))
      const save = menu.getMenuItemById("saveImageAs")

      assert(save)
      assert.equal(save.label, "Sa&ve Image As…")
      const listeners = contents.session.listenerCount("will-download")
      const failure = Promise.withResolvers<never>()
      const background = Promise.withResolvers<void>()

      process.once("uncaughtException", failure.reject)
      try {
        const done = new Promise<void>((resolve) => {
          contents.session.once("will-download", (_event, download) => {
            download.setSavePath(join(directory, `${item.name}.png`))
            download.once("done", (_event, state) => {
              assert.equal(state, item.cancel ? "cancelled" : "completed")
              resolve()
            })
            // Session downloads have no owning WebContents. An electron-dl listener left by the
            // menu action must not intercept this concurrent download and crash the main process.
            contents.session.once("will-download", (_event, download, owner) => {
              assert.equal(owner, null)
              download.setSavePath(join(directory, `${item.name}-background.png`))
              download.once("done", (_event, state) => {
                assert.equal(state, "completed")
                background.resolve()
              })
            })
            contents.session.downloadURL(url)
            if (item.cancel) setImmediate(() => download.cancel())
          })
          save.click(undefined, undefined, {})
        })
        const saving = saves.pop()

        assert(saving)
        await Promise.race([Promise.all([done, background.promise, saving]), failure.promise])
      } finally {
        process.off("uncaughtException", failure.reject)
      }

      if (!item.cancel)
        assert.deepEqual(await readFile(join(directory, `${item.name}.png`)), Buffer.from(image, "base64"))

      assert.deepEqual(await readFile(join(directory, `${item.name}-background.png`)), Buffer.from(image, "base64"))
      assert.equal(contents.session.listenerCount("will-download"), listeners)
    }

    console.info(
      "Electron fixture: dialog-selected image files, original PNG/JPEG/SVG bytes, cancellation, write errors, blob and concurrent downloads passed",
    )
  } finally {
    Menu.prototype.popup = popup
    dialog.showSaveDialog = saveDialog
    dialog.showMessageBox = messageBox
    contents.setZoomFactor(zoom)
    await contents.executeJavaScript('document.getElementById("save-image-fixture")?.remove()')
    await contents.executeJavaScript(`URL.revokeObjectURL(${JSON.stringify(blob)})`)
  }
}

async function verifyPluginEmbed(win: BrowserWindow) {
  const embeds = createEmbeds()
  const view = new WebContentsView()
  const parent = getContentView(win)
  const contents = getPrimaryWebContents(win)
  const zoom = contents.getZoomFactor()
  const children = parent.children.length
  const lifecycle = createLifecycle({
    state: initialState,
    restart: async () => assert.fail("Embed fixture must not restart"),
    enabled: () => true,
    changed: () => {},
    log: console.error,
    loader: () => async () => (owner) => ({
      ready: Promise.resolve(),
      setup: () => {
        const embed = embeds.create(owner, view, win)
        owner.contribute(() => embeds.releaseOwner(owner))
        embed.show(true)
        contents.setZoomFactor(2)
        const { width, height } = parent.getBounds()

        // Follow a real content resize; ignore the renderer's sub-zoom rounding difference.
        for (const difference of [40, 2]) {
          embeds.layout(win.id, embed.id, {
            visible: true,
            viewport: { width: width - difference, height },
            bounds: { x: 100, y: 20, width: width - difference - 116, height: 100 },
          })
          assert.deepEqual(view.getBounds(), {
            x: 100,
            y: 20,
            width: width - 116 - (difference === 2 ? 2 : 0),
            height: 100,
          })
        }
        assert.equal(view.getVisible(), true)
        assert(parent.children.includes(view), "plugin panes must belong to the primary content container")
        assert.equal(parent.children.length, children + 3)
      },
    }),
  })
  try {
    await lifecycle.activate("fixture-embed")
    assert.equal(lifecycle.failure("fixture-embed"), undefined)
  } finally {
    await lifecycle.stop()
    contents.setZoomFactor(zoom)
    view.webContents.close()
  }
  assert.equal(parent.children.length, children, "plugin disposal removes its pane and corner masks")
}

async function openSelect(contents: WebContents, selector: string) {
  contents.focus()
  await contents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).focus()`)
  contents.sendInputEvent({ type: "keyDown", keyCode: "Space" })
  contents.sendInputEvent({ type: "keyUp", keyCode: "Space" })
  await until(
    () => contents.executeJavaScript("Boolean(document.querySelector('[role=option]'))"),
    "settings select opened",
  )
}

async function capture(contents: WebContents) {
  // Native views can have their final bounds before macOS has created the first compositor surface.
  return until(
    () =>
      contents.capturePage().catch((error: unknown) => {
        if (error instanceof Error && error.message === "Current display surface not available for capture")
          return undefined
        throw error
      }),
    "painted settings surface",
  )
}

async function until<Value>(ready: () => Promise<Value>, name: string) {
  const deadline = Date.now() + 30000
  while (true) {
    const value = await ready()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${name}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
void main().catch((error) => {
  console.error(error)
  app.exit(1)
})
