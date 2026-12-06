import { expect, test } from "bun:test"
import { transition } from "./page-load"
import type { Event, State } from "./page-load"

test.each([
  ["preparing", "finished", "preparing"],
  ["preparing", "started", "loading"],
  ["preparing", "failed", "failed"],
  ["failed", "prepare", "preparing"],
  ["preparing", "disposed", "disposed"],
  ["ready", "started", "loading"],
  ["loading", "failed", "failed"],
  ["failed", "started", "loading"],
  ["failed", "finished", "ready"],
  ["loading", "disposed", "disposed"],
  ["disposed", "finished", "disposed"],
] satisfies [State["type"], Event["type"], State["type"]][])(
  "%s receives %s and becomes %s",
  (from, event, expected) => {
    expect(transition({ type: from }, { type: event }).type).toBe(expected)
  },
)
