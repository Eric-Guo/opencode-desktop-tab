import assert from "node:assert/strict"
import { createServer } from "node:http"
import { app, BrowserWindow, WebContentsView, ipcMain } from "electron"
import type { WebContents } from "electron"
import { join } from "node:path"
import { mkdir, writeFile } from "node:fs/promises"
import type { DesktopWindowHost } from "@opencode/desktop/extension"
import extension from "../src/main/index"
import { createPanel } from "../../desktop/src/main/windows/panel"
import { loadWebContents, registerRendererProtocol } from "../../desktop/src/main/windows/protocol"
import { registerRendererScheme } from "../../desktop/src/main/windows/scheme"
import { rendererFixture } from "../../desktop/test/fixture/renderer"
import { emitIpcEvent } from "../../desktop/src/main/ipc-events"
import { MenuCommandTriggered } from "../../desktop/src/shared/ipc-rpc/events"
import { createMockServerHandler } from "../../app/e2e/utils/mock-server"
// The shared API harness uses the probe's global declaration.
import type {} from "../../app/e2e/utils/visual-stability/probe"

const directory = process.env.DESKTOP_TAB_TEST_DIR!
const rendererRoot = join(directory, "renderer")
const screenshots = process.env.DESKTOP_TAB_SCREENSHOTS
app.setPath("userData", directory)
app.setPath("home", directory)
process.env.OPENCODE_CONFIG_DIR = directory
delete process.env.XDG_CONFIG_HOME
delete process.env.THAPE_SSO_BEARER_API_KEY
registerRendererScheme()
async function main() {
  console.info("Electron fixture process", { pid: process.pid, executable: process.execPath, profile: directory })
  if (screenshots) await mkdir(screenshots, { recursive: true })
  const timeout = setTimeout(() => {
    console.error("Electron smoke timed out")
    app.exit(1)
  }, 60000)
  let selected = "searchkimi"
  const changes: string[] = []
  const userFile = join(directory, ".config/opencode/opencode.jsonc")
  const configEntries = [
    {
      type: "document",
      path: join(directory, "thape-config/opencode.jsonc"),
      info: { websearch: { provider: "searchkimi" } },
    },
  ]
  const api = createMockServerHandler({
    directory,
    project: { id: "proj_desktop_fixture", worktree: directory },
    sessions: [],
    provider: { all: [], connected: [] },
    configEntries,
    pageMessages: () => ({ items: [] }),
  })
  const server = createServer(async (request, response) => {
    response.setHeader("access-control-allow-origin", "*")
    response.setHeader("access-control-allow-headers", "*")
    if (request.method === "OPTIONS") {
      response.writeHead(204).end()
      return
    }
    if (request.url?.startsWith("/api/event")) {
      response.setHeader("content-type", "text/event-stream")
      response.write('data: {"id":"evt_fixture_connected","type":"server.connected","data":{}}\n\n')
      return
    }
    if (request.url?.startsWith("/api/websearch/provider")) {
      response.setHeader("content-type", "application/json")
      response.end(
        JSON.stringify({
          data: [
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
  const rendererBridge = await rendererFixture(origin)
  process.env.ELECTRON_7777_RENDERER_URL = origin + "/legacy/"
  process.env.ELECTRON_PLM_MEETING_RENDERER_URL = origin + "/meeting/"
  delete process.env.ELECTRON_LOCAL_TWO_RENDERER_URL
  await mkdir(join(rendererRoot, "sigma-agents"))
  await writeFile(
    join(rendererRoot, "sigma-agents/7777.html"),
    "<!doctype html><title>7777</title><body>Main agent</body>",
  )
  await writeFile(
    join(rendererRoot, "sigma-agents/plm-meeting.html"),
    "<!doctype html><title>PLM Meeting</title><body>Meeting agent</body>",
  )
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
  registerRendererProtocol(rendererRoot)
  console.info("Electron fixture: app ready")
  extension.environment!({ resourcesPath: directory })
  assert.equal(process.env.OPENCODE_CONFIG_DIR, directory)
  await extension.initialize!()
  assert.deepEqual(extension.serviceCors!(), [origin])
  Object.entries(extension.ipc!({ connection: async () => ({ url: origin, password: "fixture-password" }) })).forEach(
    ([channel, handler]) => ipcMain.handle(channel, handler),
  )
  ipcMain.handle("desktop-window-snapshot", () => ({ storage: {}, extensions: rendererBridge.extensions }))
  const records = new Map<string, string>()
  const commands: string[] = []
  const storage = {
    get: (name: string, key: string) => records.get(`${name}:${key}`) ?? null,
    set: (name: string, key: string, value: string) => {
      records.set(`${name}:${key}`, value)
    },
    clear: (name: string) => {
      ;[...records.keys()].filter((key) => key.startsWith(name + ":")).forEach((key) => records.delete(key))
    },
  }
  function create(id: string) {
    const win = new BrowserWindow({
      show: false,
      width: 1000,
      height: 700,
      ...(process.platform === "darwin" ? { titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 14 } } : {}),
      webPreferences: { backgroundThrottling: false },
    })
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
    const shell = extension.createWindow!({
      window: win,
      id,
      preloadRoot: directory,
      storage,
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
        if (options.id === "opencode") rendererBridge.bind(view.webContents)
        void loadWebContents(view.webContents, options.html, { ...options, devURL: options.devURL ?? false })
        return view
      },
      createPanel(options) {
        const view = createPanel(win, {
          rendererRoot,
          preloadRoot: directory,
          preload: options.preload,
          backgroundColor: "#12121f",
          openExternal: (url) => commands.push(url),
        })
        track(view.webContents)
        void loadWebContents(view.webContents, options.html, { devURL: false }).catch((error) => {
          console.error("Production panel load failed", error)
          app.exit(1)
        })
        return view
      },
      trackContents: (value) => {
        value.setBackgroundThrottling(false)
        track(value)
      },
      load: (value, html) => loadWebContents(value, html, { devURL: false }),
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
    return { win, shell, bar: contents[0]!, renderers, colors, contents, preloadErrors }
  }
  async function loaded(contents: WebContents) {
    while (!contents.getURL() || contents.isLoadingMainFrame()) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  try {
    const first = create("first")
    console.info("Electron fixture: window created")
    await loaded(first.bar)
    assert.deepEqual(first.preloadErrors, [], "production preloads must initialize inside the Electron sandbox")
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
    await site.loadURL(origin + "/page2")
    await first.bar.executeJavaScript(
      "document.querySelector('#settings').click(); window.desktopTabs.action('subscribe')",
    )
    const settings = first.shell.active()
    console.info("Electron fixture: settings opened")
    await loaded(settings)
    assert.equal(settings.getURL(), "oc://renderer/desktop-tab/settings.html")
    assert.equal(await settings.executeJavaScript("document.querySelector('h1').textContent"), "SigmaAgents settings")
    assert.equal(await settings.executeJavaScript("typeof window.electron"), "undefined")
    assert.equal(await settings.executeJavaScript("typeof window.desktopTabAccount"), "undefined")
    assert.deepEqual(extension.rendererData!(settings), {})
    await settings.executeJavaScript("window.sigmaSettings.get()")
    assert.equal(await settings.executeJavaScript("document.querySelector('#provider').options.length"), 2)
    await settings.executeJavaScript(
      "document.querySelector('#provider').value = 'exa'; document.querySelector('#save').click()",
    )
    const deadline = Date.now() + 10000
    while (
      !changes.includes("exa") ||
      !(await settings.executeJavaScript(
        "document.querySelector('#status').textContent === window.sigmaSettings.copy.searchSaved",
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
          "document.querySelector('#status').textContent === window.sigmaSettings.copy.searchOverridden",
        ),
      "real higher-priority override warning",
    )
    assert.equal(await settings.executeJavaScript("document.querySelector('#effective').textContent"), "searchkimi")
    assert.equal(await settings.executeJavaScript("document.querySelector('#provider').value"), "exa")
    configEntries.pop()
    await settings.executeJavaScript("document.querySelector('#retry').click()")
    await until(
      () =>
        settings.executeJavaScript(
          "document.querySelector('#effective').textContent === 'exa' && !document.querySelector('#status').textContent",
        ),
      "saved selection after removing fixture override",
    )
    console.info("Electron fixture: settings saved")
    first.win.show()
    settings.focus()
    for (const width of [1000, 420]) {
      if (first.win.getSize()[0] !== width) {
        const resized = new Promise<void>((resolve) => first.win.once("resize", () => resolve()))
        first.win.setSize(width, 700)
        await resized
      }
      const viewportDeadline = Date.now() + 10000
      while ((await settings.executeJavaScript("innerWidth")) !== first.win.getContentBounds().width - 80) {
        if (Date.now() > viewportDeadline)
          throw new Error(
            `Settings viewport resize timed out: ${JSON.stringify({
              window: first.win.getContentBounds(),
              viewport: await settings.executeJavaScript("({width: innerWidth, ratio: devicePixelRatio})"),
              zoom: settings.getZoomFactor(),
              views: first.win.contentView.children.map((view) => view.getBounds()),
            })}`,
          )
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      assert.equal(await settings.executeJavaScript("document.documentElement.scrollWidth <= innerWidth"), true)
      assert.equal(await settings.executeJavaScript("innerWidth"), first.win.getContentBounds().width - 80)
      const screenshot = await capture(settings)
      assert.equal(screenshot.isEmpty(), false)
      if (screenshots) await writeFile(join(screenshots, `sigma-settings-${width - 80}.png`), screenshot.toPNG())
    }
    await assert.rejects(
      () => settings.executeJavaScript("window.sigmaSettings.set('deepseek')"),
      /Invalid search provider/,
    )
    assert.deepEqual(changes, ["exa"])
    await assert.rejects(
      () => settings.executeJavaScript("fetch('http://127.0.0.1:1/api/config')"),
      /fetch|Content Security/i,
    )
    await settings.executeJavaScript("window.sigmaSettings.openCode()")
    assert.equal(first.shell.active(), first.shell.primary)
    assert.equal(first.shell.contentView!.getVisible(), true)
    assert(site.isDestroyed())
    assert.deepEqual(commands, ["settings.open"])
    const originalSettings = () =>
      first.shell.primary.executeJavaScript(
        "Boolean(document.querySelector('[data-testid=settings-screen]')?.checkVisibility() && document.querySelector('[data-testid=settings-screen]').innerText.includes('General'))",
      )
    await until(originalSettings, "original OpenCode settings content")
    const screenshot = await capture(first.shell.primary)
    assert.equal(screenshot.isEmpty(), false)
    if (screenshots) await writeFile(join(screenshots, "opencode-settings.png"), screenshot.toPNG())
    console.info("Electron fixture: original OpenCode settings rendered through production IPC")
    for (const tab of ["opencode", "site"]) {
      await first.shell.primary.executeJavaScript(
        "[...document.querySelectorAll('[data-testid=settings-screen] button')].find(button => button.textContent.trim() === 'Back to app').click()",
      )
      await until(
        () => first.shell.primary.executeJavaScript("!document.querySelector('[data-testid=settings-screen]')"),
        "return to app",
      )
      await first.bar.executeJavaScript(`window.desktopTabs.select('${tab}')`)
      await first.bar.executeJavaScript(
        "document.querySelector('#settings').click(); window.desktopTabs.action('subscribe')",
      )
      assert.equal(first.shell.active(), settings)
      await until(
        () =>
          settings.executeJavaScript(
            "document.querySelector('#provider').value === 'exa' && !document.querySelector('#save').disabled",
          ),
        "saved SigmaAgents settings",
      )
      await settings.executeJavaScript("document.querySelector('#opencode').click()")
      await until(originalSettings, "original OpenCode settings after reopening")
      assert.equal(first.shell.active(), first.shell.primary)
      assert.equal(first.shell.contentView!.getVisible(), true)
    }
    console.info("Electron fixture: both settings pages reopen from OpenCode and web tabs")
    first.win.hide()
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
    assert.equal(await first.shell.active().executeJavaScript("document.title"), "7777")
    await first.bar.executeJavaScript("window.desktopTabs.select('plm-meeting')")
    await loaded(first.shell.active())
    assert.notEqual(first.shell.active(), meeting)
    assert.equal(first.shell.active().getURL(), "oc://renderer/sigma-agents/plm-meeting.html")
    assert.equal(await first.shell.active().executeJavaScript("document.title"), "PLM Meeting")
    assert.equal(extension.rendererData!(first.shell.active()).localAgent, "plm-meeting")
    assert.deepEqual(extension.rendererData!(first.shell.active()).storageKeys, {
      sessionID: "meeting.session",
      sessionDirectory: "meeting.directory",
      promptDraft: "meeting.draft",
    })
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
      webPreferences: { preload: join(directory, "settings.cjs"), sandbox: true, contextIsolation: true },
    })
    await rogue.loadURL(origin)
    await assert.rejects(
      () => rogue.webContents.executeJavaScript("window.sigmaSettings.set('exa')"),
      /Invalid desktop tab sender/,
    )
    rogue.destroy()
    await settings.loadURL("data:text/html,<body>Untrusted settings</body>")
    await assert.rejects(() => settings.executeJavaScript("window.sigmaSettings.get()"), /Invalid settings origin/)
    await first.shell.active().loadURL("data:text/html,<body>Untrusted</body>")
    await assert.rejects(
      () => first.shell.active().executeJavaScript("window.api.awaitInitialization()"),
      /Invalid desktop tab origin/,
    )
    await first.bar.executeJavaScript("window.desktopTabs.action('login')")
    assert.equal(commands.at(-1), "sso.login")
    assert.equal(await first.shell.primary.executeJavaScript("window.desktopTabAccount.currentUser()"), null)
    assert.equal(await extension.request!(first.shell.primary, "account.current-user"), null)
    let stopped = false
    await extension.beforeQuit!({
      async stopService() {
        stopped = true
      },
    })
    assert(stopped)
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
    assert(first.bar.isDestroyed())
    first.win.destroy()
    second.win.destroy()
    stranger.destroy()
    console.log(
      "Electron smoke passed: UI, mixed local/web agents, independent dev/bundled renderers, release/restore, initialization, multi-window isolation, sender/origin checks, login action, disposal",
    )
    clearTimeout(timeout)
    await rendererBridge.dispose()
    await api.dispose()
    server.close()
    app.exit(0)
  } catch (error) {
    console.error(error)
    console.error(
      await Promise.all(
        BrowserWindow.getAllWindows().flatMap((win) =>
          win.contentView.children
            .filter((view): view is WebContentsView => view instanceof WebContentsView)
            .map((view) => view.webContents.executeJavaScript("document.body.innerText.slice(0, 1200)")),
        ),
      ),
    )
    clearTimeout(timeout)
    await rendererBridge.dispose()
    await api.dispose()
    server.closeAllConnections()
    server.close()
    BrowserWindow.getAllWindows().forEach((win) => win.destroy())
    app.exit(1)
  }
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
