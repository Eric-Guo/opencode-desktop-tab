import type { View, WebContentsView } from "electron"
import type { Browser, createBrowserPane } from "@opencode/gui-plugins/browser/desktop"
import type { Embed, ServerEndpoint } from "@opencode/plugin/gui/main"
import type { DesktopExtensionServices, DesktopWindowHost } from "@opencode/desktop/extension"
import type { BrowserPaneAction, BrowserPaneBounds } from "@opencode/nexus-ui/browser-pane"
import { Effect, Exit, Option, Schema, Scope } from "effect"
import { attachment, initialState, ready, snapshot, transition } from "./nexus-browser-machine"
import type { Event } from "./nexus-browser-machine"
import { electronHttp, serviceClient, serviceEndpoint } from "./service-client"
import { channels } from "../shared/api"

const STORAGE = "opencode.nexus-browser"

export function createNexusBrowser(
  host: Pick<DesktopWindowHost, "window" | "storage" | "log">,
  renderer: WebContentsView,
  root: View,
  connection: DesktopExtensionServices["connection"],
) {
  const contents = renderer.webContents
  const embeds = new Map<string, { show(): void }>()
  const pages = new Map<string, string>()
  const lifetime = new AbortController()
  let state = initialState()
  let binding: { pane: ReturnType<typeof createBrowserPane>; scope: Scope.Closeable } | undefined
  let refreshWork = Promise.resolve()
  let loading: string | undefined
  let bounds: BrowserPaneBounds = null
  let visible = false

  function publish() {
    const value = snapshot(state)
    if (value && !contents.isDestroyed()) contents.send(channels.nexusState, value)
  }

  function dispatch(event: Event) {
    const next = transition(state, event)
    const changed = next.phase !== state.phase || next.reveal !== state.reveal
    state = next
    if (changed) {
      publish()
      updateViews()
    }
  }

  function updateViews() {
    for (const embed of embeds.values()) embed.show()
  }

  function loadFocused() {
    const current = ready(state)
    const pane = binding?.pane
    if (!pane || !visible || !bounds || !current) return
    const tabID = current.inventory.focusedTabID
    if (!tabID || loading === tabID || pages.has(tabID)) return

    loading = tabID
    try {
      pane.load(host.window.id, current.attachment.binding, tabID)
    } catch (error) {
      host.log("Could not load Nexus Browser tab", error)
    } finally {
      loading = undefined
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
      const focused = ready(state)?.inventory.focusedTabID
      const next = visible && allowed && !!focused && pages.get(focused) === id && right > left && bottom > top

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
    const previous = binding
    binding = undefined
    pages.clear()

    if (previous)
      await Effect.runPromise(Scope.close(previous.scope, Exit.void)).catch((error: unknown) =>
        host.log("Could not close Nexus Browser", error),
      )
  }

  async function connect(attempt: string) {
    const result = await Effect.runPromise(discover(connection).pipe(electronHttp, Effect.timeout("8 seconds")), {
      signal: lifetime.signal,
    })
    const before = state.phase
    dispatch({ type: "discovered", attempt, ...result })
    if (state.phase === before) return

    await detach()
    const target = attachment(state)
    if (target?.binding !== attempt) return
    const { createBrowserPane, createRefs, StoredBrowser } = await import("@opencode/gui-plugins/browser/desktop")
    if (attachment(state)?.binding !== attempt) return

    const endpoint = target.endpoint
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
        if (attachment(state)?.binding !== binding) return

        if (event.type === "embed") {
          pages.set(event.tabID, event.embed)
          updateViews()
        }
        if (event.type === "focus") dispatch({ type: "focus", binding })
        if (event.type !== "state") return

        // A suspended binding can report the inventory it saved for a reconnect.
        if (
          !event.state ||
          event.error === "browser.pane.registration.closed" ||
          event.error === "browser.pane.suspended" ||
          event.error === "browser.pane.replaced"
        ) {
          pages.clear()
          dispatch({
            type: "ended",
            binding,
            reason: event.error === "browser.pane.replaced" ? "replaced" : "disconnected",
          })
          // Let the pane finish emitting and releasing its binding before disposing its runtime.
          queueMicrotask(() => {
            if (!attachment(state)) void detach()
          })
          return
        }
        const inventory = event.state
        for (const id of pages.keys()) {
          if (!inventory.tabs.some((tab) => tab.id === id)) pages.delete(id)
        }
        dispatch({ type: "inventory", binding, inventory })
        loadFocused()
      },
    })
    const scope = Scope.makeUnsafe()
    Effect.runSync(
      Scope.addFinalizer(
        scope,
        Effect.promise(() => pane.dispose()),
      ),
    )
    binding = { pane, scope }
    // The pane bounds registration and its finalizer rejects registration if this view closes first.
    await pane.register(host.window.id, target.binding, { server: endpoint.id, session: target.session })
  }

  return {
    refresh() {
      // A renderer subscribing after initial registration still needs the current snapshot.
      publish()
      const attempt = crypto.randomUUID()
      dispatch({ type: "refresh", attempt })
      if (state.attempt !== attempt) return refreshWork

      refreshWork = connect(attempt)
        .catch(async () => {
          if (state.attempt !== attempt) return
          host.log("Could not connect Nexus Browser")
          dispatch({ type: "failed", attempt })
          await detach()
        })
        .finally(() => dispatch({ type: "settled", attempt }))
      return refreshWork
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
      const current = ready(state)
      const pane = binding?.pane
      if (!pane || !current) throw new Error("Browser unavailable")

      if (action.type === "open") {
        await pane.command(host.window.id, current.attachment.binding, { type: "tabs.open" })
        return
      }

      const tabID = current.inventory.tabs.find((tab) => tab.id === action.tabID)?.id
      if (!tabID) throw new Error("Tab unavailable")

      const command: Browser.Action =
        action.type === "navigate"
          ? { type: "navigate", tabID, url: action.url }
          : {
              type: action.type === "focus" ? "tabs.focus" : action.type === "close" ? "tabs.close" : action.type,
              tabID,
            }
      await pane.command(host.window.id, current.attachment.binding, command)
    },
    close() {
      dispatch({ type: "close" })
      lifetime.abort()
      void detach()
    },
  }
}

const discover = Effect.fn("DesktopTab.discoverBrowser")(function* (
  connection: DesktopExtensionServices["connection"],
) {
  const service = yield* Effect.promise(connection)
  if (!service.password) return yield* Effect.fail(new Error("The local OpenCode service is unavailable."))

  const endpoint: ServerEndpoint = {
    id: "sidecar",
    sameMachine: false,
    ...serviceEndpoint(service),
  }
  const client = yield* serviceClient(endpoint)
  const settings = (yield* client.experimental.nexus.extensions()).find((row) => row.id === "nexus.browser")
  const session = settings?.configuration.desktop_session
  if (settings?.ready && settings.restart_required) return { endpoint, result: { mode: "restart" as const } }
  if (settings?.ready && settings.configuration.backend === "desktop" && typeof session === "string")
    return { endpoint, result: { mode: "desktop" as const, session } }
  return { endpoint, result: { mode: "inactive" as const } }
})
