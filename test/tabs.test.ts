import { expect, test } from "bun:test"
import { createTabController } from "../src/main/tabs"
import type { DesktopTab } from "../src/main/desktop-tabs"

const tabs: DesktopTab[] = [
  { type: "primary", id: "opencode", title: "OpenCode", label: "O", skipDisplay: true },
  {
    type: "web",
    id: "site",
    title: "Site",
    label: "S",
    skipDisplay: false,
    url: "https://example.com",
    partition: "site",
    releaseWhenLostFocus: true,
  },
  { type: "local", id: "renderer", title: "Renderer", label: "R", skipDisplay: false, html: "7777/index.html" },
  {
    type: "local",
    id: "second",
    title: "Second",
    label: "2",
    skipDisplay: true,
    html: "7777/index.html",
    releaseWhenLostFocus: true,
  },
]
function fixture(failure?: "attach" | "release" | "dispose" | "blur") {
  const releases: string[] = []
  const creations: string[] = []
  const changes: string[] = []
  const attachmentError = new Error("could not attach view")
  const view = (id: string) => ({
    id,
    visible: false,
    setVisible(visible: boolean) {
      this.visible = visible
    },
  })
  const primary = view("opencode")
  const controller = createTabController(tabs, {
    primary,
    create(tab) {
      creations.push(tab.id)
      return view(tab.id)
    },
    attach() {
      if ((failure === "attach" || failure === "release") && creations.length === 1) throw attachmentError
    },
    release(view) {
      releases.push(view.id)
      if (failure === "blur" && view.id === "site") throw new Error("could not close site")
      if (failure === "dispose" && view === primary) throw new Error("could not close primary")
      if (failure === "release" && creations.length === 1) throw new Error("could not release view")
    },
    changed(tab) {
      changes.push(tab.id)
    },
  })
  return { controller, primary, creations, releases, changes }
}
test("hidden primary stays available for settings; sites are lazy and released on blur", () => {
  const f = fixture()
  f.controller.select("opencode")
  expect(f.creations).toEqual([])
  expect(f.primary.visible).toBe(true)
  f.controller.select("site")
  const first = f.controller.active()
  f.controller.select("site")
  expect(f.creations).toEqual(["site"])
  f.controller.select("renderer")
  expect(f.releases).toEqual(["site"])
  f.controller.select("site")
  expect(f.controller.active()).not.toBe(first)
  f.controller.select("opencode")
  expect(f.controller.active()).toBe(f.primary)
  expect(f.controller.views().map((view) => view.id)).toEqual(["opencode", "renderer"])
})
test("unknown selections preserve the active page and window controllers are independent", () => {
  const first = fixture()
  const second = fixture()
  first.controller.select("site")
  first.controller.select("missing")
  expect(first.controller.id()).toBe("site")
  expect(second.controller.id()).toBe("opencode")
  first.controller.dispose()
  expect(first.releases).toEqual(["opencode", "site"])
  expect(second.releases).toEqual([])
})

test("multiple local agents sharing a renderer keep separate views and obey their own release policy", () => {
  const f = fixture()
  f.controller.select("renderer")
  const retained = f.controller.active()
  f.controller.select("second")
  const released = f.controller.active()
  expect(released).not.toBe(retained)
  expect(retained.visible).toBe(false)
  expect(released.visible).toBe(true)
  f.controller.select("renderer")
  expect(f.controller.active()).toBe(retained)
  expect(f.releases).toEqual(["second"])
  f.controller.select("second")
  expect(f.controller.active()).not.toBe(released)
  f.controller.dispose()
  expect(f.releases).toEqual(["second", "opencode", "renderer", "second"])
})

test("disposal is terminal: selecting or disposing again never reacquires a view", () => {
  const f = fixture()
  f.controller.select("site")
  f.controller.dispose()
  f.controller.dispose()
  f.controller.select("renderer")
  expect(f.creations).toEqual(["site"])
  expect(f.releases).toEqual(["opencode", "site"])
  expect(f.controller.views()).toEqual([])
})

test("a failed release still drains every retained tab exactly once", () => {
  const f = fixture("dispose")
  f.controller.select("renderer")
  f.controller.select("site")

  expect(() => f.controller.dispose()).toThrow(AggregateError)
  expect(f.controller.views()).toEqual([])
  f.controller.dispose()
  expect(f.releases).toEqual(["opencode", "renderer", "site"])
})

test("a failed blur release still shows and announces the committed tab exactly once", () => {
  const f = fixture("blur")
  f.controller.select("site")

  expect(() => f.controller.select("renderer")).toThrow("could not close site")
  expect(f.controller.active()).toMatchObject({ id: "renderer", visible: true })
  expect(f.changes).toEqual(["site", "renderer"])
  f.controller.dispose()
  expect(f.releases).toEqual(["site", "opencode", "renderer"])
})

test.each(["attach", "release"] as const)("an attachment failure permits retry after an error in %s", (failure) => {
  const f = fixture(failure)
  f.controller.select("opencode")
  expect(() => f.controller.select("site")).toThrow("could not attach view")
  expect(f.controller.active()).toBe(f.primary)
  expect(f.primary.visible).toBe(true)
  expect(f.controller.views()).toEqual([f.primary])
  expect(f.releases).toEqual(["site"])

  f.controller.select("site")
  expect(f.controller.active().id).toBe("site")
  expect(f.creations).toEqual(["site", "site"])
  f.controller.dispose()
  expect(f.releases).toEqual(["site", "opencode", "site"])
  expect(f.controller.views()).toEqual([])
})
