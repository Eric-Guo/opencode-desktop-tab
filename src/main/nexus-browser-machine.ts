import type { Browser } from "@opencode/gui-plugins/browser/desktop"
import type { BrowserPaneState } from "@opencode/nexus-ui/browser-pane"
import type { ServerEndpoint } from "@opencode/plugin/gui/main"

type Attachment = { binding: string; endpoint: ServerEndpoint; session: string }
type Phase =
  | { status: "inactive" | "restart" | "disconnected" | "replaced" | "closed" }
  | { status: "connecting"; attachment: Attachment }
  | { status: "ready"; attachment: Attachment; inventory: Browser.State }

export type State = { phase: Phase; attempt?: string; reveal: number }
type Discovery = { mode: "inactive" | "restart" } | { mode: "desktop"; session: string }
export type Event =
  | { type: "refresh" | "failed" | "settled"; attempt: string }
  | { type: "discovered"; attempt: string; endpoint: ServerEndpoint; result: Discovery }
  | { type: "inventory"; binding: string; inventory: Browser.State }
  | { type: "ended"; binding: string; reason: "replaced" | "disconnected" }
  | { type: "focus"; binding: string }
  | { type: "close" }

export const initialState = (): State => ({ phase: { status: "inactive" }, reveal: 0 })

export function attachment(state: State) {
  return "attachment" in state.phase ? state.phase.attachment : undefined
}

export function ready(state: State) {
  return state.phase.status === "ready" ? state.phase : undefined
}

export function transition(state: State, event: Event): State {
  const phase = state.phase
  if (phase.status === "closed") return state
  if (event.type === "close") return { phase: { status: "closed" }, reveal: state.reveal }
  if (event.type === "refresh") return state.attempt ? state : { ...state, attempt: event.attempt }
  if ("attempt" in event && event.attempt !== state.attempt) return state
  if ("binding" in event && event.binding !== attachment(state)?.binding) return state

  switch (event.type) {
    case "settled":
      return { ...state, attempt: undefined }
    case "failed":
      return phase.status === "replaced" ? state : { ...state, phase: { status: "disconnected" } }
    case "ended":
      return { ...state, phase: { status: event.reason } }
    case "focus":
      return { ...state, reveal: state.reveal + 1 }
    case "inventory":
      if (phase.status !== "connecting" && phase.status !== "ready") return state
      return { ...state, phase: { status: "ready", attachment: phase.attachment, inventory: event.inventory } }
    case "discovered": {
      const result = event.result
      if (
        phase.status === "ready" &&
        phase.attachment.endpoint.url === event.endpoint.url &&
        phase.attachment.endpoint.headers.authorization === event.endpoint.headers.authorization &&
        (result.mode === "restart" || (result.mode === "desktop" && result.session === phase.attachment.session))
      )
        return state

      if (result.mode !== "desktop") return { ...state, phase: { status: result.mode } }
      return {
        ...state,
        phase: {
          status: "connecting",
          attachment: { binding: event.attempt, endpoint: event.endpoint, session: result.session },
        },
      }
    }
  }
}

export function snapshot(state: State): BrowserPaneState | undefined {
  if (state.phase.status === "closed") return
  const inventory = state.phase.status === "ready" ? state.phase.inventory : { tabs: [], focusedTabID: null }
  return { status: state.phase.status, ...inventory, reveal: state.reveal }
}
