import { createSignal, onCleanup } from "solid-js"
import type { IpcClient } from "@opencode/plugin/gui"
import { Settings } from "../shared/settings"
import { useSettingsPage } from "./settings-page"
import { available, busy, initialState, transition, unavailable } from "./request-machine"
import type { Event, FailureReason } from "./request-machine"

/** A decoded form validation failure keeps the previous snapshot editable. */
export class SettingsFailure extends Error {
  constructor(readonly reason: FailureReason) {
    super(reason)
  }
}

/** One owner for reads, writes and invalidations; editable drafts belong to the section. */
export function createSettingsSection<T, Input>(input: {
  section: typeof Settings.spec.events.changed.Type
  read(api: IpcClient<typeof Settings.spec>, signal: AbortSignal): Promise<T>
  write(api: IpcClient<typeof Settings.spec>, value: Input, signal: AbortSignal): Promise<T>
  apply(value: T, saved: boolean): void
}) {
  const page = useSettingsPage()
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
      const signal = AbortSignal.any([page.signal, controller.signal])
      void Promise.try(() =>
        command.type === "read" ? input.read(page.api, signal) : input.write(page.api, command.input, signal),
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
  page.subscribe(input.section, dispatch)
  onCleanup(() => dispatch({ type: "disposed" }))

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
