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
  return events.reduce((state, event) => transition(state, event).state, start)
}

const checking = run([refresh])
const attached = run([refresh, discover, inventory, { type: "settled", attempt: "first" }])
const checkingAgain = run([{ type: "refresh", attempt: "second" }], attached)

test.each([
  { name: "joins an existing discovery", state: checking, event: { type: "refresh", attempt: "duplicate" } },
  {
    name: "close discards a pending discovery result",
    state: run([{ type: "close" }], checking),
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
    state: run(
      [
        {
          ...discover,
          attempt: "second",
          result: { mode: "desktop", session: "another" },
        },
      ],
      checkingAgain,
    ),
    event: inventory,
  },
  {
    name: "a replaced binding cannot publish again",
    state: run([{ type: "ended", binding: "first", reason: "browser.pane.replaced" }], attached),
    event: inventory,
  },
] satisfies { name: string; state: State; event: Event }[])("$name", ({ state, event }) => {
  const next = transition(state, event)
  expect(next.state).toBe(state)
  expect(next.command).toBeUndefined()
})

test("rotated credentials require a new binding and a replaced registration stays replaced when its promise rejects", () => {
  const rotated = transition(checkingAgain, {
    ...discover,
    attempt: "second",
    endpoint: { ...endpoint, headers: { authorization: "new" } },
  })
  expect(snapshot(rotated.state)?.status).toBe("connecting")
  expect(rotated.command).toMatchObject({
    type: "attach",
    target: { binding: "second", endpoint: { headers: { authorization: "new" } } },
    previous: { binding: "first" },
  })
  const ended = transition(rotated.state, { type: "ended", binding: "second", reason: "browser.pane.replaced" })
  expect(ended.command).toEqual({ type: "detach", binding: "second" })
  const replaced = run(
    [
      { type: "failed", attempt: "second" },
      { type: "settled", attempt: "second" },
    ],
    ended.state,
  )
  expect(snapshot(replaced)).toEqual({ status: "replaced", tabs: [], focusedTabID: null, reveal: 0 })
  expect(attachment(replaced)).toBeUndefined()
  const closed = transition(replaced, { type: "close" })
  expect(snapshot(closed.state)).toBeUndefined()
  expect(closed.command).toEqual({ type: "close" })
})
