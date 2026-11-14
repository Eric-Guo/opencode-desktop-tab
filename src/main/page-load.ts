import type { WebContents } from "electron"

export type State = { readonly type: "loading" | "ready" | "failed" | "disposed" }
type Current = { state: State; timer: ReturnType<typeof setTimeout> | undefined }

export type Event = { readonly type: "started" | "finished" | "failed" | "disposed" }

export function transition(state: State, event: Event): State {
  if (state.type === "disposed") return state
  const type = event.type === "started" ? "loading" : event.type === "finished" ? "ready" : event.type
  return state.type === type && event.type !== "started" ? state : { type }
}

/** Each contents owns its listeners and timeout; consumers read only its projected phase. */
export function trackPageLoad(contents: WebContents, changed: () => void) {
  const current: Current = {
    state: { type: contents.isLoadingMainFrame() ? "loading" : "ready" },
    timer: undefined,
  }
  const dispatch = (event: Event) => {
    const next = transition(current.state, event)
    if (next === current.state) return
    current.state = next
    clearTimeout(current.timer)
    if (next.type === "loading") current.timer = setTimeout(() => dispatch({ type: "failed" }), 30_000)
    if (next.type !== "disposed") changed()
  }
  const start = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (details.isMainFrame && !details.isSameDocument) dispatch({ type: "started" })
  }
  const finish = () => dispatch({ type: "finished" })
  const fail = (_event: Electron.Event, code: number, _description: string, _url: string, main: boolean) => {
    if (main && code !== -3) dispatch({ type: "failed" })
  }
  contents.on("did-start-navigation", start)
  contents.on("did-finish-load", finish)
  contents.on("did-fail-load", fail)
  contents.once("destroyed", () => {
    dispatch({ type: "disposed" })
    contents.off("did-start-navigation", start)
    contents.off("did-finish-load", finish)
    contents.off("did-fail-load", fail)
  })
  if (current.state.type === "loading") current.timer = setTimeout(() => dispatch({ type: "failed" }), 30_000)

  return () => (current.state.type === "disposed" ? "ready" : current.state.type)
}
