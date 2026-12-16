import type { Browser, PaneCloseReason } from "@opencode/gui-plugins/browser/desktop"
import type { BrowserPaneState } from "@opencode/nexus-ui/browser-pane"
import type { ServerEndpoint } from "@opencode/plugin/gui/main"

export type Attachment = { binding: string; endpoint: ServerEndpoint; session: string }
type Pane =
  | { status: "inactive" | "restart" | "disconnected" | "replaced" }
  | { status: "connecting"; attachment: Attachment }
  | { status: "ready"; attachment: Attachment; inventory: Browser.State }

export type State = (
  | { type: "idle"; pane: Pane }
  | { type: "refreshing"; pane: Pane; attempt: string }
  | { type: "closed" }
) & { reveal: number }
type Discovery = { mode: "inactive" | "restart" } | { mode: "desktop"; session: string }
export type Event =
  | { type: "refresh" | "failed" | "settled"; attempt: string }
  | { type: "discovered"; attempt: string; endpoint: ServerEndpoint; result: Discovery }
  | { type: "inventory"; binding: string; inventory: Browser.State }
  | { type: "ended"; binding: string; reason: PaneCloseReason | undefined }
  | { type: "focus"; binding: string }
  | { type: "close" }

export type Command =
  | { type: "discover"; attempt: string }
  | { type: "attach"; target: Attachment; previous: Attachment | undefined }
  | { type: "detach"; binding: string }
  | { type: "close" }

export const initialState = (): State => ({ type: "idle", pane: { status: "inactive" }, reveal: 0 })

export const pane = (state: State) => (state.type === "closed" ? undefined : state.pane)

export const attempt = (state: State) => (state.type === "refreshing" ? state.attempt : undefined)

export function attachment(state: State) {
  const current = pane(state)
  return current?.status === "connecting" || current?.status === "ready" ? current.attachment : undefined
}

export function ready(state: State) {
  const current = pane(state)
  return current?.status === "ready" ? current : undefined
}

export function transition(state: State, event: Event): { state: State; command?: Command } {
  if (state.type === "closed") return { state }
  if (event.type === "close") return { state: { type: "closed", reveal: state.reveal }, command: { type: "close" } }
  if (event.type === "refresh") {
    if (state.type === "refreshing") return { state }
    return {
      state: { ...state, type: "refreshing", attempt: event.attempt },
      command: { type: "discover", attempt: event.attempt },
    }
  }
  if ("attempt" in event && event.attempt !== attempt(state)) return { state }
  const previous = attachment(state)
  if ("binding" in event && event.binding !== previous?.binding) return { state }

  switch (event.type) {
    case "settled":
      return { state: { type: "idle", pane: state.pane, reveal: state.reveal } }
    case "failed":
      if (state.pane.status === "replaced") return { state }
      return {
        state: { ...state, pane: { status: "disconnected" } },
        command: previous && { type: "detach", binding: previous.binding },
      }
    case "ended":
      return {
        state: { ...state, pane: { status: event.reason === "browser.pane.replaced" ? "replaced" : "disconnected" } },
        command: { type: "detach", binding: event.binding },
      }
    case "focus":
      return { state: { ...state, reveal: state.reveal + 1 } }
    case "inventory":
      if (!previous) return { state }
      return { state: { ...state, pane: { status: "ready", attachment: previous, inventory: event.inventory } } }
    case "discovered": {
      const result = event.result
      if (
        state.pane.status === "ready" &&
        state.pane.attachment.endpoint.url === event.endpoint.url &&
        state.pane.attachment.endpoint.headers.authorization === event.endpoint.headers.authorization &&
        (result.mode === "restart" || (result.mode === "desktop" && result.session === state.pane.attachment.session))
      )
        return { state }

      if (result.mode !== "desktop")
        return {
          state: { ...state, pane: { status: result.mode } },
          command: previous && { type: "detach", binding: previous.binding },
        }
      const target = { binding: event.attempt, endpoint: event.endpoint, session: result.session }
      return {
        state: { ...state, pane: { status: "connecting", attachment: target } },
        command: { type: "attach", target, previous },
      }
    }
  }
}

export function snapshot(state: State): BrowserPaneState | undefined {
  const current = pane(state)
  if (!current) return
  const inventory = current.status === "ready" ? current.inventory : { tabs: [], focusedTabID: null }
  return { status: current.status, ...inventory, reveal: state.reveal }
}
