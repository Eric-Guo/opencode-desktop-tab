import { expect, test } from "bun:test"
import { busy, initialState, transition } from "./request-machine"
import type { State } from "./request-machine"

test("refreshes coalesce behind a write and stale reads cannot overwrite the saved result", () => {
  const loading = transition(initialState<string>(), { type: "activated" }).state
  const ready = transition(loading, { type: "succeeded", attempt: loading.attempt, value: "before" }).state
  const saving = transition(ready, { type: "save", input: "after" }).state
  const refresh = transition(saving, { type: "refresh" }).state
  expect(transition(refresh, { type: "succeeded", attempt: loading.attempt, value: "stale" }).state).toBe(refresh)
  const result = transition(refresh, { type: "succeeded", attempt: saving.attempt, value: "after" })
  expect(result.state).toEqual({ type: "loading", attempt: saving.attempt + 1, value: "after" })
  expect(result.commands).toEqual([
    { type: "apply", value: "after", saved: true },
    { type: "read", attempt: saving.attempt + 1 },
  ])
})

test.each(["suspended", "disposed"] as const)(
  "%s rejects late completions while retaining the last snapshot",
  (type) => {
    const saving: State<string> = { type: "saving", attempt: 3, value: "snapshot", refresh: false }
    const ended = transition(saving, { type })
    expect(ended.commands).toEqual([{ type: "abort" }])
    expect(ended.state.value).toBe("snapshot")
    expect(transition(ended.state, { type: "succeeded", attempt: 3, value: "late" }).state).toBe(ended.state)
    const activated = transition(ended.state, { type: "activated" })
    expect(activated.state.type).toBe(type === "disposed" ? "disposed" : "loading")
  },
)

test("failure releases the form for retry and duplicate saves never start another write", () => {
  const ready: State<string> = { type: "ready", attempt: 1, value: "snapshot", saved: false }
  const saving = transition(ready, { type: "save", input: "next" }).state
  expect(transition(saving, { type: "save", input: "duplicate" }).state).toBe(saving)
  const failed = transition(saving, { type: "failed", attempt: saving.attempt, reason: "invalid" }).state
  expect(failed.type).toBe("failed")
  expect(failed.value).toBe("snapshot")
  expect(transition(failed, { type: "refresh" }).commands.at(-1)?.type).toBe("read")
})

test.each([
  ["succeeded", "invalid"],
  ["failed", "invalid"],
  ["succeeded", "nativeOriginChanged"],
  ["failed", "nativeOriginChanged"],
] as const)("a deferred refresh that %s preserves the %s save error", (type, reason) => {
  const ready: State<string> = { type: "ready", attempt: 1, value: "previous", saved: false }
  const saving = transition(ready, { type: "save", input: "draft" }).state
  const invalidated = transition(saving, { type: "refresh" }).state
  const repeated = transition(invalidated, { type: "refresh" })
  expect(repeated.commands).toEqual([])

  const read = transition(repeated.state, { type: "failed", attempt: 2, reason })
  expect(read.commands).toEqual([{ type: "read", attempt: 3 }])
  expect(read.state).toMatchObject({ type: "failed", reason, value: "previous" })
  expect(busy(read.state)).toBe(true)
  expect(transition(read.state, { type: "save", input: "draft" }).commands).toEqual([])
  expect(transition(read.state, { type: "succeeded", attempt: 2, value: "stale" }).state).toBe(read.state)

  const ended = transition(read.state, { type: "suspended" }).state
  expect(transition(ended, { type: "succeeded", attempt: 3, value: "late" }).state).toBe(ended)

  const settled = transition(
    read.state,
    type === "succeeded" ? { type, attempt: 3, value: "current" } : { type, attempt: 3, reason: "request" },
  )
  expect(settled.state).toEqual({
    type: "failed",
    reason,
    attempt: 3,
    value: type === "succeeded" ? "current" : "previous",
  })
  expect(settled.commands).toEqual(type === "succeeded" ? [{ type: "apply", value: "current", saved: false }] : [])
  expect(busy(settled.state)).toBe(false)
})
