import type { View, WebContentsView } from "electron"
import type { Browser, createBrowserPane } from "@opencode/gui-plugins/browser/desktop"
import type { Embed, ServerEndpoint } from "@opencode/plugin/gui/main"
import type { DesktopExtensionServices, DesktopWindowHost } from "@opencode/desktop/extension"
import type { BrowserPaneAction, BrowserPaneBounds } from "@opencode/nexus-ui/browser-pane"
import { Effect, Exit, Fiber, Option, Schema, Scope } from "effect"
import { attachment, attempt, initialState, pane, ready, snapshot, transition } from "./nexus-browser-machine"
import type { Attachment, Command, Event } from "./nexus-browser-machine"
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
  const lifetime = Scope.makeUnsafe()
  let state = initialState()
  let binding: { id: string; pane: ReturnType<typeof createBrowserPane>; scope: Scope.Closeable } | undefined
  let refreshWork = Promise.resolve()
  let loading: string | undefined
  let bounds: BrowserPaneBounds = null
  let visible = false

  function publish() {
    const value = snapshot(state)
    if (value && !contents.isDestroyed()) contents.send(channels.nexusState, value)
  }

  function dispatch(event: Event): Effect.Effect<void> {
    const next = transition(state, event)
    const changed = pane(next.state) !== pane(state) || next.state.reveal !== state.reveal
    state = next.state
    if (changed) {
      publish()
      updateViews()
    }
    return next.command ? perform(next.command) : Effect.void
  }

  function perform(command: Command): Effect.Effect<void> {
    switch (command.type) {
      case "discover":
        return discover(connection).pipe(
          electronHttp,
          Effect.timeout("8 seconds"),
          Effect.flatMap((result) => dispatch({ type: "discovered", attempt: command.attempt, ...result })),
          Effect.catchCause(() => {
            if (attempt(state) !== command.attempt) return Effect.void
            host.log("Could not connect Nexus Browser")
            return dispatch({ type: "failed", attempt: command.attempt })
          }),
          Effect.ensuring(Effect.suspend(() => dispatch({ type: "settled", attempt: command.attempt }))),
        )
      case "attach": {
        const release = command.previous ? detach(command.previous.binding) : Effect.void
        return release.pipe(Effect.andThen(attach(command.target)))
      }
      case "detach":
        return detach(command.binding)
      case "close":
        binding = undefined
        pages.clear()
        return closeScope(lifetime)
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

  function detach(id: string) {
    const previous = binding
    if (previous?.id !== id) return Effect.void
    binding = undefined
    pages.clear()
    return closeScope(previous.scope)
  }

  function closeScope(scope: Scope.Closeable) {
    return Scope.close(scope, Exit.void).pipe(
      Effect.catchCause((cause) => Effect.sync(() => host.log("Could not close Nexus Browser", cause))),
    )
  }

  const attach = Effect.fnUntraced(function* (target: Attachment) {
    const { createBrowserPane, createRefs, PaneCloseReason, StoredBrowser } = yield* Effect.promise(
      () => import("@opencode/gui-plugins/browser/desktop"),
    )
    if (attachment(state)?.binding !== target.binding) return

    const endpoint = target.endpoint
    const isCloseReason = Schema.is(PaneCloseReason)
    const ref = createRefs({
      get value() {
        return Number(host.storage.get(STORAGE, "refs")) || 0
      },
      set: (value) => host.storage.set(STORAGE, "refs", String(value)),
    })
    const options = {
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
        const reason = isCloseReason(event.error) ? event.error : undefined
        if (!event.state || reason) {
          const release = dispatch({ type: "ended", binding, reason })
          // Let the pane finish emitting and releasing its binding before disposing its runtime.
          queueMicrotask(() => Effect.runFork(release))
          return
        }
        const inventory = event.state
        for (const id of pages.keys()) {
          if (!inventory.tabs.some((tab) => tab.id === id)) pages.delete(id)
        }
        dispatch({ type: "inventory", binding, inventory })
        loadFocused()
      },
    } satisfies Parameters<typeof createBrowserPane>[0]
    const scope = yield* Scope.fork(lifetime)
    const opened = yield* Effect.acquireRelease(
      Effect.sync(() => createBrowserPane(options)),
      (current) => Effect.promise(() => current.dispose()),
    ).pipe(
      Scope.provide(scope),
      Effect.onError(() => closeScope(scope)),
    )
    binding = { id: target.binding, pane: opened, scope }
    // The pane owns the registration deadline and cancellation of its underlying request.
    yield* Effect.promise(() =>
      opened.register(host.window.id, target.binding, { server: endpoint.id, session: target.session }),
    )
  })

  return {
    refresh() {
      // A renderer subscribing after initial registration still needs the current snapshot.
      publish()
      if (attempt(state)) return refreshWork

      refreshWork = Effect.runPromise(
        dispatch({ type: "refresh", attempt: crypto.randomUUID() }).pipe(
          Effect.forkIn(lifetime),
          Effect.flatMap(Fiber.await),
          Effect.asVoid,
        ),
      )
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
      Effect.runFork(dispatch({ type: "close" }))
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
