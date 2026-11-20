import type { View, WebContentsView } from "electron"
import { OpenCode } from "@opencode/client/promise"
import type { Browser, createBrowserPane } from "@opencode/gui-plugins/browser/desktop"
import type { Embed, ServerEndpoint } from "@opencode/plugin/gui/main"
import type { DesktopWindowHost } from "@opencode/desktop/extension"
import type { BrowserPaneAction, BrowserPaneBounds, BrowserPaneState } from "@opencode/nexus-ui/browser-pane"
import { Option, Schema } from "effect"

const STORAGE = "opencode.nexus-browser"
type State = Omit<BrowserPaneState, "tabs" | "focusedTabID"> & Browser.State

export function createNexusBrowser(
  host: Pick<DesktopWindowHost, "window" | "storage" | "log">,
  renderer: WebContentsView,
  root: View,
  connection: () => Promise<{ url: string; password: string | null }>,
) {
  const contents = renderer.webContents
  const embeds = new Map<string, { show(): void }>()
  const pages = new Map<string, string>()
  let state: State = { status: "inactive", tabs: [], focusedTabID: null, reveal: 0 }
  let active:
    | {
        pane: ReturnType<typeof createBrowserPane>
        endpoint: ServerEndpoint
        binding: string
        session: string
        load?: string
      }
    | undefined
  let pending: Promise<void> | undefined
  let bounds: BrowserPaneBounds = null
  let visible = false
  let closed = false

  const emit = (patch: Partial<State> = {}) => {
    state = { ...state, ...patch }
    if (!contents.isDestroyed()) contents.send("nexus-browser-state", state)
  }

  function updateViews() {
    for (const embed of embeds.values()) embed.show()
  }

  function loadFocused() {
    const attachment = active
    const tabID = state.focusedTabID

    if (!attachment || !visible || !bounds || state.status !== "ready" || !tabID) return
    if (attachment.load === tabID || pages.has(tabID)) return

    attachment.load = tabID

    try {
      attachment.pane.load(host.window.id, attachment.binding, tabID)
    } catch (error) {
      host.log("Could not load Nexus Browser tab", error)
    } finally {
      delete attachment.load
    }
  }

  function createEmbed(view: WebContentsView): Embed {
    const id = crypto.randomUUID()
    const listeners = new Set<(value: boolean) => void>()
    let allowed = true
    let shown = false

    view.setVisible(false)
    root.addChildView(view)

    const show = () => {
      const viewport = renderer.getBounds()
      const scale = contents.isDestroyed() ? 1 : contents.getZoomFactor()
      const left = bounds ? Math.max(0, Math.round(bounds.x * scale)) : 0
      const top = bounds ? Math.max(0, Math.round(bounds.y * scale)) : 0
      const right = bounds ? Math.min(viewport.width, Math.round((bounds.x + bounds.width) * scale)) : 0
      const bottom = bounds ? Math.min(viewport.height, Math.round((bounds.y + bounds.height) * scale)) : 0
      const next =
        !closed &&
        visible &&
        allowed &&
        state.status === "ready" &&
        !!state.focusedTabID &&
        pages.get(state.focusedTabID) === id &&
        right > left &&
        bottom > top

      if (next) view.setBounds({ x: left, y: top, width: right - left, height: bottom - top })
      if (next === shown) return

      shown = next
      view.setVisible(next)
      listeners.forEach((listener) => listener(next))
    }
    embeds.set(id, { show })

    return {
      id,
      show(value) {
        allowed = value
        show()
      },
      on(_, listener) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      async capture() {
        if (shown && !view.webContents.isDestroyed()) return view.webContents.capturePage()
      },
      dispose() {
        allowed = false
        show()
        listeners.clear()
        embeds.delete(id)
        root.removeChildView(view)
      },
    }
  }

  async function detach() {
    const previous = active
    active = undefined
    pages.clear()
    emit({ tabs: [], focusedTabID: null })
    updateViews()
    await previous?.pane.dispose()
  }

  async function connect() {
    const service = await connection()

    if (closed) return
    if (!service.password) throw new Error("The local OpenCode service is unavailable.")

    const headers = { authorization: "Basic " + Buffer.from("opencode:" + service.password).toString("base64") }
    const client = OpenCode.make({ baseUrl: service.url, headers })
    const settings = (await client.experimental.nexus.extensions({ signal: AbortSignal.timeout(8000) })).find(
      (row) => row.id === "nexus.browser",
    )

    if (closed) return
    const session = settings?.configuration.desktop_session
    const sameService =
      active?.endpoint.url === service.url && active.endpoint.headers.authorization === headers.authorization

    if (settings?.ready && settings.restart_required) {
      if (sameService && state.status === "ready") {
        emit()
        return
      }
      await detach()
      emit({ status: "restart" })
      return
    }
    if (!settings?.ready || settings.configuration.backend !== "desktop" || typeof session !== "string") {
      await detach()
      emit({ status: "inactive" })
      return
    }
    if (sameService && active?.session === session && state.status === "ready") {
      emit()
      return
    }

    emit({ status: "connecting" })
    await detach()
    const { createBrowserPane, createRefs, StoredBrowser } = await import("@opencode/gui-plugins/browser/desktop")

    if (closed) return
    const endpoint: ServerEndpoint = { url: service.url, headers, id: "sidecar", sameMachine: false }
    const ref = createRefs({
      get value() {
        return Number(host.storage.get(STORAGE, "refs")) || 0
      },
      set: (value) => host.storage.set(STORAGE, "refs", String(value)),
    })
    const pane = createBrowserPane({
      windows: { get: (id) => (host.window.id === id ? host.window : undefined), contents: () => contents },
      serverEndpoints: { get: (id) => (id === endpoint.id ? endpoint : undefined) },
      restore: {
        load(key) {
          const raw = host.storage.get(STORAGE, key)
          return (
            (raw && Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(StoredBrowser))(raw))) || {
              tabs: [],
              focusedTabID: null,
            }
          )
        },
        save: (key, snapshot) => host.storage.set(STORAGE, key, JSON.stringify(snapshot)),
        remove: (key) => host.storage.set(STORAGE, key, "null"),
      },
      ref,
      embeds: { create: createEmbed },
      toolbar: false,
      emit(_, { binding, event }) {
        if (closed || active?.binding !== binding) return

        if (event.type === "embed") pages.set(event.tabID, event.embed)
        if (event.type === "focus") emit({ reveal: state.reveal + 1 })
        if (event.type === "state") {
          // A closed binding can still report its saved tab inventory.
          if (
            !event.state ||
            event.error === "browser.pane.registration.closed" ||
            event.error === "browser.pane.suspended"
          ) {
            const status = event.error === "browser.pane.replaced" ? "replaced" : "disconnected"
            pages.clear()
            emit({ status, tabs: [], focusedTabID: null })
          } else {
            const tabs = event.state.tabs
            for (const id of pages.keys()) {
              if (!tabs.some((tab) => tab.id === id)) pages.delete(id)
            }
            emit({ status: "ready", tabs, focusedTabID: event.state.focusedTabID })
            loadFocused()
          }
        }
        updateViews()
      },
    })
    const binding = crypto.randomUUID()

    active = { pane, endpoint, binding, session }
    await pane.register(host.window.id, binding, { server: endpoint.id, session })
  }

  const close = () => {
    if (closed) return

    closed = true
    visible = false
    void detach().catch((error: Error) => host.log("Could not close Nexus Browser", error))
  }

  return {
    refresh() {
      emit()
      if (closed) return Promise.resolve()
      if (pending) return pending

      pending = connect()
        .catch(() => {
          if (closed || state.status === "replaced") return

          host.log("Could not connect Nexus Browser")
          emit({ status: "disconnected" })
          updateViews()
        })
        .finally(() => {
          pending = undefined
        })
      return pending
    },
    layout(rect: BrowserPaneBounds) {
      bounds = rect
      loadFocused()
      updateViews()
    },
    visible(value: boolean) {
      visible = value
      loadFocused()
      updateViews()
    },
    async command(action: BrowserPaneAction) {
      if (!active || state.status !== "ready") throw new Error("Browser unavailable")

      if (action.type === "open") {
        await active.pane.command(host.window.id, active.binding, { type: "tabs.open" })
        return
      }

      const tabID = state.tabs.find((tab) => tab.id === action.tabID)?.id
      if (!tabID) throw new Error("Tab unavailable")

      const command: Browser.Action =
        action.type === "navigate"
          ? { type: "navigate", tabID, url: action.url }
          : {
              type: action.type === "focus" ? "tabs.focus" : action.type === "close" ? "tabs.close" : action.type,
              tabID,
            }
      await active.pane.command(host.window.id, active.binding, command)
    },
    close,
  }
}
