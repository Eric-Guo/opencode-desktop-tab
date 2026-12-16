import type { WebContents } from "electron"

export type State =
  | { readonly type: "preparing" | "starting"; readonly attempt: number }
  | { readonly type: "failed"; readonly retry?: number }
  | { readonly type: "loading" | "ready" | "disposed" }

export type Event =
  | { readonly type: "retry" | "started" | "finished" | "failed" | "disposed" }
  | { readonly type: "prepared" | "initial.failed"; readonly attempt: number }

export type InitialPage = {
  url: string
  prepare(): Promise<void>
  log(error: unknown): void
}

export function transition(state: State, event: Event): State {
  if (state.type === "disposed") return state
  if (event.type === "disposed") return { type: "disposed" }
  if (event.type === "started") return { type: "loading" }
  if (event.type === "retry")
    return state.type === "failed" && state.retry !== undefined ? { type: "preparing", attempt: state.retry } : state

  if ("attempt" in state) {
    if (event.type === "failed") return { type: "failed", retry: state.attempt + 1 }
    if (!("attempt" in event) || event.attempt !== state.attempt) return state
    if (event.type === "initial.failed") return { type: "failed", retry: state.attempt + 1 }
    return state.type === "preparing" ? { type: "starting", attempt: state.attempt } : state
  }

  // A late finish from the blank page cannot recover a failed preparation.
  if (state.type === "failed" && state.retry !== undefined) return state
  if (event.type === "finished" && state.type !== "ready") return { type: "ready" }
  if (event.type === "failed" && state.type !== "failed") return { type: "failed" }
  return state
}

/** Each contents owns its listeners and timeout; consumers read only its projected phase. */
export function trackPageLoad(contents: WebContents, changed: () => void, initial?: InitialPage) {
  const current: { state: State; timer?: ReturnType<typeof setTimeout> } = {
    state: initial ? { type: "preparing", attempt: 1 } : { type: contents.isLoadingMainFrame() ? "loading" : "ready" },
  }
  const disposed = () => current.state.type === "disposed" || contents.isDestroyed()
  const dispatch = (event: Event) => {
    const next = transition(current.state, event)
    if (next === current.state) return
    current.state = next
    drive(next)
    if (next.type !== "disposed") changed()
  }
  function drive(state: State) {
    clearTimeout(current.timer)
    if (state.type === "loading" || "attempt" in state)
      current.timer = setTimeout(() => dispatch({ type: "failed" }), 30_000)

    if (!initial || !("attempt" in state)) return
    // Cookie restoration and network setup can be shared. Only this attempt may start navigation.
    const failed = (error: unknown) => {
      if (disposed() || current.state !== state) return
      dispatch({ type: "initial.failed", attempt: state.attempt })
      initial.log(error)
    }
    if (state.type === "preparing") {
      void Promise.try(() => initial.prepare()).then(() => {
        if (!disposed()) dispatch({ type: "prepared", attempt: state.attempt })
      }, failed)
      return
    }
    void Promise.try(() => contents.loadURL(initial.url)).catch(failed)
  }
  const start = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (details.isMainFrame && !details.isSameDocument) dispatch({ type: "started" })
  }
  const finish = () => dispatch({ type: "finished" })
  const fail = (_event: Electron.Event, code: number, _description: string, _url: string, main: boolean) => {
    if (main && code !== -3) dispatch({ type: "failed" })
  }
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
  drive(current.state)

  return {
    phase: () => {
      if (current.state.type === "disposed") return "ready"
      if ("attempt" in current.state) return "loading"
      return current.state.type
    },
    reload() {
      if (disposed() || "attempt" in current.state) return
      if (current.state.type === "failed" && current.state.retry !== undefined) return dispatch({ type: "retry" })
      contents.reload()
    },
    dispose,
  }
}
