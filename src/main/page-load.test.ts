import { expect, jest, test } from "bun:test"
import { EventEmitter } from "node:events"
import type { WebContents } from "electron"
import { trackPageLoad, transition } from "./page-load"
import type { Event, State } from "./page-load"

const preparing = { type: "preparing", attempt: 1 } as const
const prepared = { type: "prepared", attempt: 1 } as const

test("a stalled cookie restore times out and only the retry starts navigation when it completes", async () => {
  const restore = Promise.withResolvers<void>()
  const loaded = Promise.withResolvers<void>()
  const requests: string[] = []
  // The initial load only needs the contents' events, destruction flag and navigation entry point.
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    async loadURL(url: string) {
      requests.push(url)
      loaded.resolve()
    },
  }) as WebContents

  jest.useFakeTimers()
  try {
    const tracker = trackPageLoad(contents, () => {}, {
      url: "https://example.com/",
      prepare: () => restore.promise,
      log: (error) => {
        throw error
      },
    })
    jest.advanceTimersByTime(29_999)
    expect(tracker.phase()).toBe("loading")
    jest.advanceTimersByTime(1)
    expect(tracker.phase()).toBe("failed")
    tracker.reload()
    expect(tracker.phase()).toBe("loading")
    restore.resolve()
    await loaded.promise
    expect(requests).toEqual(["https://example.com/"])
    tracker.dispose()
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    jest.useRealTimers()
  }
})

test.each(["preparing", "starting"] as const)("a %s timeout offers one fresh preparation", (type) => {
  const pending = { type, attempt: 1 }
  expect(transition(pending, { type: "retry" })).toBe(pending)
  const failed = transition(pending, { type: "failed" })
  expect(failed).toEqual({ type: "failed", retry: 2 })
  expect(transition(failed, { type: "finished" })).toBe(failed)
  expect(transition(failed, prepared)).toBe(failed)

  const retry = transition(failed, { type: "retry" })
  expect(retry).toEqual({ type: "preparing", attempt: 2 })
  expect(transition(retry, prepared)).toBe(retry)
  expect(transition(retry, { type: "initial.failed", attempt: 1 })).toBe(retry)
  expect(transition(retry, { type: "prepared", attempt: 2 })).toEqual({ type: "starting", attempt: 2 })
})

test("only the current preparation can start navigation, and a started load uses native reload", () => {
  const starting = transition(preparing, prepared)
  expect(transition(starting, prepared)).toBe(starting)
  const loading = transition(starting, { type: "started" })
  expect(transition(loading, { type: "initial.failed", attempt: 1 })).toBe(loading)
  const failed = transition(loading, { type: "failed" })
  expect(failed).toEqual({ type: "failed" })
  expect(transition(failed, { type: "retry" })).toBe(failed)
  const disposed = transition(preparing, { type: "disposed" })
  expect(transition(disposed, prepared)).toBe(disposed)
})

test.each([
  [preparing, "finished", "preparing"],
  [preparing, "started", "loading"],
  [preparing, "disposed", "disposed"],
  [{ type: "ready" }, "started", "loading"],
  [{ type: "loading" }, "failed", "failed"],
  [{ type: "failed" }, "started", "loading"],
  [{ type: "failed" }, "finished", "ready"],
  [{ type: "loading" }, "disposed", "disposed"],
  [{ type: "disposed" }, "finished", "disposed"],
] satisfies [State, Exclude<Event["type"], "prepared" | "initial.failed">, State["type"]][])(
  "%j receives %s and becomes %s",
  (from, event, expected) => {
    expect(transition(from, { type: event }).type).toBe(expected)
  },
)
