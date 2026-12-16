import { createContext, createMemo, onCleanup, onMount, useContext } from "solid-js"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import type definition from "../shared/plugin"
import { Settings } from "../shared/settings"

type Section = typeof Settings.spec.events.changed.Type
type PageEvent = { type: "refresh" | "activated" } | { type: "suspended"; reason?: "pending" | "disabled" | "failed" }

export const SettingsPageContext = createContext<ReturnType<typeof createSettingsPage>>()

export function useSettingsPage() {
  const page = useContext(SettingsPageContext)
  if (!page) throw new Error("Missing Sigma settings page")
  return page
}

export function createSettingsPage() {
  const ctx = usePlugin<typeof definition>()
  const live = ctx.use(Settings)
  const listeners = new Map<Section, (event: PageEvent) => void>()
  const invalidated = new Set<Section>()
  let refreshScheduled = false
  const provider = createMemo(() => {
    const current = live()
    if (current.status === "active")
      return { type: "activated" as const, client: current.value, generation: current.generation }

    return { type: "suspended" as const, reason: current.status === "inactive" ? current.reason : ("pending" as const) }
  })
  const broadcast = (event: PageEvent) => listeners.forEach((dispatch) => dispatch(event))
  const invalidate = (...sections: Section[]) => {
    sections.forEach((section) => invalidated.add(section))
    if (refreshScheduled || !invalidated.size) return

    // The server can deliver config and provider changes in the same batch.
    refreshScheduled = true
    queueMicrotask(() => {
      refreshScheduled = false
      const sections = [...invalidated]
      invalidated.clear()
      sections.forEach((section) => listeners.get(section)?.({ type: "refresh" }))
    })
  }
  const refresh = () => invalidate(...listeners.keys())

  // A raw Live source would collapse pending, disabled and failed into a single inactive state.
  createKeyed(
    provider,
    (current) => {
      invalidated.clear()
      if (current.type === "activated") {
        current.client.on("changed", invalidate)
        onCleanup(() => broadcast({ type: "suspended" }))
      }
      broadcast(current)
    },
    {
      equals: (previous, next) =>
        previous.type === "activated"
          ? next.type === "activated" && previous.generation === next.generation
          : next.type === "suspended" && previous.reason === next.reason,
    },
  )
  createKeyed(
    () =>
      ctx.servers
        .list()
        .map((id) => ctx.servers.get(id))
        .find((server) => server?.builtin && server.connected)?.data,
    (data) => {
      refresh()
      onCleanup(
        data.listen(({ details }) => {
          switch (details.type) {
            case "server.connected":
              return refresh()
            case "config.updated":
              return invalidate("search", "fetch", "image")
            case "websearch.updated":
              return invalidate("search")
            case "model.updated":
              return invalidate("image")
          }
        }),
      )
    },
  )
  onMount(() => window.addEventListener("focus", refresh))
  onCleanup(() => {
    window.removeEventListener("focus", refresh)
    invalidated.clear()
  })

  return {
    api: ctx.main(Settings),
    signal: ctx.signal,
    subscribe(section: Section, dispatch: (event: PageEvent) => void) {
      listeners.set(section, dispatch)
      dispatch(provider())
      onCleanup(() => listeners.delete(section))
    },
  }
}
