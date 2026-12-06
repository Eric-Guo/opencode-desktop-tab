import type { WebContents } from "electron"

export type State = { readonly type: "preparing" | "loading" | "ready" | "failed" | "disposed" }
type Current = { state: State; timer: ReturnType<typeof setTimeout> | undefined }

export type Event = { readonly type: "prepare" | "started" | "finished" | "failed" | "disposed" }
export type InitialPage = {
  url: string
  prepare(): Promise<void>
  log(error: unknown): void
}

export function transition(state: State, event: Event): State {
  if (state.type === "disposed") return state
  if (state.type === "preparing" && event.type === "finished") return state

  const type =
    event.type === "prepare"
      ? "preparing"
      : event.type === "started"
        ? "loading"
        : event.type === "finished"
          ? "ready"
          : event.type
  return state.type === type && event.type !== "started" ? state : { type }
}

/** Each contents owns its listeners and timeout; consumers read only its projected phase. */
export function trackPageLoad(contents: WebContents, changed: () => void, initial?: InitialPage) {
  const current: Current = {
    state: { type: initial ? "preparing" : contents.isLoadingMainFrame() ? "loading" : "ready" },
    timer: undefined,
  }
  let pendingInitial = initial
  const dispatch = (event: Event) => {
    const next = transition(current.state, event)
    if (next === current.state) return
    current.state = next
    clearTimeout(current.timer)
    if (next.type === "loading") current.timer = setTimeout(() => dispatch({ type: "failed" }), 30_000)
    if (next.type !== "disposed") changed()
  }
  async function loadInitial(page: InitialPage) {
    try {
      await page.prepare()
      if (!disposed()) await contents.loadURL(page.url)
    } catch (error) {
      if (disposed()) return

      // After navigation starts, Electron reports failures through did-fail-load.
      if (pendingInitial) dispatch({ type: "failed" })
      page.log(error)
    }
  }
  const start = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (!details.isMainFrame || details.isSameDocument) return

    pendingInitial = undefined
    dispatch({ type: "started" })
  }
  const finish = () => dispatch({ type: "finished" })
  const fail = (_event: Electron.Event, code: number, _description: string, _url: string, main: boolean) => {
    if (main && code !== -3) dispatch({ type: "failed" })
  }
  const disposed = () => current.state.type === "disposed" || contents.isDestroyed()
  const dispose = () => {
    if (current.state.type === "disposed") return

    dispatch({ type: "disposed" })
    contents.off("did-start-navigation", start)
    contents.off("did-finish-load", finish)
    contents.off("did-fail-load", fail)
    contents.off("destroyed", dispose)
  }
  contents.on("did-start-navigation", start)
  contents.on("did-finish-load", finish)
  contents.on("did-fail-load", fail)
  contents.once("destroyed", dispose)
  if (current.state.type === "loading") current.timer = setTimeout(() => dispatch({ type: "failed" }), 30_000)
  if (initial) void loadInitial(initial)

  return {
    phase: () => {
      if (current.state.type === "disposed") return "ready"
      if (current.state.type === "preparing") return "loading"
      return current.state.type
    },
    reload() {
      if (disposed()) return
      if (!pendingInitial) return contents.reload()
      if (current.state.type !== "failed") return

      dispatch({ type: "prepare" })
      void loadInitial(pendingInitial)
    },
    dispose,
  }
}
