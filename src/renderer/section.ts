import { createSignal, onCleanup, onMount } from "solid-js"
import { createKeyed, usePlugin } from "@opencode/plugin/gui"
import type { IpcClient } from "@opencode/plugin/gui"
import { Settings } from "../shared/settings"
import type definition from "../shared/plugin"
import { available, busy, initialState, transition, unavailable } from "./request-machine"
import type { Event } from "./request-machine"

/** A decoded form validation failure keeps the previous snapshot editable. */
export class SettingsFailure extends Error {
  constructor(readonly reason: "invalid" | "request") {
    super(reason)
  }
}

/** One owner for reads, writes and invalidations; editable drafts belong to the section. */
export function createSettingsSection<T, Input>(input: {
  section: "search" | "image" | "proxy" | "nexus"
  read(api: IpcClient<typeof Settings.spec>, signal: AbortSignal): Promise<T>
  write(api: IpcClient<typeof Settings.spec>, value: Input, signal: AbortSignal): Promise<T>
  apply(value: T, saved: boolean): void
}) {
  const ctx = usePlugin<typeof definition>()
  const api = ctx.main(Settings)
  const [state, setState] = createSignal(initialState<T>())
  const controllers = new Map<number, AbortController>()
  const dispatch = (event: Event<T, Input>) => {
    const next = transition(state(), event)
    setState(() => next.state)
    next.commands.forEach((command) => {
      if (command.type === "abort") {
        controllers.forEach((controller) => controller.abort())
        controllers.clear()
        return
      }
      if (command.type === "apply") return input.apply(command.value, command.saved)

      const controller = new AbortController()
      controllers.set(command.attempt, controller)
      const signal = AbortSignal.any([ctx.signal, controller.signal])
      void Promise.try(() =>
        command.type === "read" ? input.read(api, signal) : input.write(api, command.input, signal),
      )
        .then(
          (value) => dispatch({ type: "succeeded", attempt: command.attempt, value }),
          (cause: unknown) =>
            dispatch({
              type: "failed",
              attempt: command.attempt,
              reason: cause instanceof SettingsFailure ? cause.reason : "request",
            }),
        )
        .finally(() => controllers.delete(command.attempt))
    })
  }
  const refresh = () => dispatch({ type: "refresh" })
  // Provider generations own subscriptions and requests, while the form and its draft stay mounted.
  const live = ctx.use(Settings)
  createKeyed(
    live,
    (active) => {
      active.on("changed", (section) => {
        if (section === input.section) refresh()
      })
      dispatch({ type: "activated" })
      onCleanup(() => dispatch({ type: "suspended" }))
    },
    {
      otherwise: () => {
        const current = live()
        dispatch({ type: "suspended", reason: current.status === "inactive" ? current.reason : "pending" })
      },
    },
  )
  createKeyed(
    () =>
      ctx.servers
        .list()
        .map((id) => ctx.servers.get(id))
        .find((server) => server?.builtin && server.connected),
    (server) => {
      refresh()
      onCleanup(
        server.data.listen(({ details }) => {
          if (
            details.type === "config.updated" ||
            details.type === "server.connected" ||
            (input.section === "search" && details.type === "websearch.updated") ||
            (input.section === "image" && details.type === "model.updated")
          )
            refresh()
        }),
      )
    },
  )
  onMount(() => window.addEventListener("focus", refresh))
  onCleanup(() => {
    window.removeEventListener("focus", refresh)
    dispatch({ type: "disposed" })
  })

  return {
    state,
    value: () => state().value,
    busy: () => busy(state()),
    available: () => available(state()),
    unavailable: () => unavailable(state()),
    refresh,
    save: (value: Input) => dispatch({ type: "save", input: value }),
  }
}
