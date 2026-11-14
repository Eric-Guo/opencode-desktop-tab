import type { DesktopTab } from "./desktop-tabs"

export type State =
  | { readonly type: "running"; readonly active: string; readonly retained: readonly string[] }
  | { readonly type: "disposed" }
export type Event = { readonly type: "select"; readonly id: string } | { readonly type: "dispose" }
export type Command = { readonly type: "create" | "release" | "show" | "changed"; readonly id: string }

export const initialState = (): State => ({ type: "running", active: "opencode", retained: ["opencode"] })

export function transition(
  state: State,
  event: Event,
  tabs: readonly DesktopTab[],
): { state: State; commands: readonly Command[] } {
  if (state.type === "disposed") return { state, commands: [] }
  if (event.type === "dispose")
    return { state: { type: "disposed" }, commands: state.retained.map((id) => ({ type: "release", id })) }
  const tab = tabs.find((tab) => tab.id === event.id)
  if (!tab) return { state, commands: [] }
  const previous = tabs.find((tab) => tab.id === state.active)
  const release =
    previous && previous.id !== tab.id && previous.id !== "opencode" && previous.releaseWhenLostFocus
      ? previous.id
      : undefined
  const create = !state.retained.includes(tab.id)

  return {
    state: {
      type: "running",
      active: tab.id,
      retained: [...state.retained.filter((id) => id !== release), ...(create ? [tab.id] : [])],
    },
    commands: [
      ...(create ? [{ type: "create" as const, id: tab.id }] : []),
      { type: "show", id: tab.id },
      ...(release ? [{ type: "release" as const, id: release }] : []),
      { type: "changed", id: tab.id },
    ],
  }
}

export const selected = (state: State) => (state.type === "running" ? state.active : undefined)
