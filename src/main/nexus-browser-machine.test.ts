import { expect, test } from "bun:test"
import { attachment, initialState, snapshot, transition } from "./nexus-browser-machine"
import type { Event, State } from "./nexus-browser-machine"

const endpoint = { id: "sidecar", sameMachine: false, url: "http://localhost", headers: { authorization: "fixture" } }
const refresh = { type: "refresh", attempt: "first" } as const
const discover = {
  type: "discovered",
  attempt: "first",
  result: { mode: "desktop", session: "session" },
  endpoint,
} as const
const inventory = { type: "inventory", binding: "first", inventory: { tabs: [], focusedTabID: null } } as const

function run(events: readonly Event[], start = initialState()) {
  return events.reduce(transition, start)
}

const checking = run([refresh])
const attached = run([refresh, discover, inventory, { type: "settled", attempt: "first" }])
const checkingAgain = transition(attached, { type: "refresh", attempt: "second" })

test.each([
  { name: "joins an existing discovery", state: checking, event: { type: "refresh", attempt: "duplicate" } },
  {
    name: "close discards a pending discovery result",
    state: transition(checking, { type: "close" }),
    event: discover,
  },
  {
    name: "a restart keeps the working binding",
    state: checkingAgain,
    event: { ...discover, attempt: "second", result: { mode: "restart" } },
  },
  {
    name: "an unchanged session keeps the working binding",
    state: checkingAgain,
    event: { ...discover, attempt: "second" },
  },
  {
    name: "an old binding cannot publish after reconnect",
    state: transition(checkingAgain, {
      ...discover,
      attempt: "second",
      result: { mode: "desktop", session: "another" },
    }),
    event: inventory,
  },
  {
    name: "a replaced binding cannot publish again",
    state: transition(attached, { type: "ended", binding: "first", reason: "replaced" }),
    event: inventory,
  },
] satisfies { name: string; state: State; event: Event }[])("$name", ({ state, event }) => {
  expect(transition(state, event)).toBe(state)
})

test("rotated credentials require a new binding and a replaced registration stays replaced when its promise rejects", () => {
  const rotated = transition(checkingAgain, {
    ...discover,
    attempt: "second",
    endpoint: { ...endpoint, headers: { authorization: "new" } },
  })
  expect(snapshot(rotated)?.status).toBe("connecting")
  expect(attachment(rotated)?.binding).toBe("second")
  const replaced = run(
    [
      { type: "ended", binding: "second", reason: "replaced" },
      { type: "failed", attempt: "second" },
      { type: "settled", attempt: "second" },
    ],
    rotated,
  )
  expect(snapshot(replaced)).toEqual({ status: "replaced", tabs: [], focusedTabID: null, reveal: 0 })
  expect(attachment(replaced)).toBeUndefined()
  expect(snapshot(transition(replaced, { type: "close" }))).toBeUndefined()
})
