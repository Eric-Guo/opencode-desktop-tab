import type { NativeFailure } from "../shared/settings"

export type FailureReason = "invalid" | "request" | NativeFailure["reason"]

export type State<T> = {
  readonly attempt: number
  readonly value: T | undefined
} & (
  | { readonly type: "waiting"; readonly reason: "pending" | "disabled" | "failed" }
  | { readonly type: "loading" }
  | { readonly type: "saving"; readonly refresh: boolean }
  | { readonly type: "ready"; readonly saved: boolean }
  | { readonly type: "failed"; readonly reason: FailureReason; readonly reconciling?: true }
  | { readonly type: "disposed" }
)

export type Event<T, Input> =
  | { readonly type: "activated" }
  | { readonly type: "refresh" }
  | { readonly type: "suspended"; readonly reason?: "pending" | "disabled" | "failed" }
  | { readonly type: "disposed" }
  | { readonly type: "save"; readonly input: Input }
  | { readonly type: "succeeded"; readonly attempt: number; readonly value: T }
  | { readonly type: "failed"; readonly attempt: number; readonly reason?: FailureReason }

export type Command<T, Input> =
  | { readonly type: "read"; readonly attempt: number }
  | { readonly type: "write"; readonly attempt: number; readonly input: Input }
  | { readonly type: "apply"; readonly value: T; readonly saved: boolean }
  | { readonly type: "abort" }

export function initialState<T>(): State<T> {
  return { type: "waiting", reason: "pending", attempt: 0, value: undefined }
}

export function transition<T, Input>(
  state: State<T>,
  event: Event<T, Input>,
): {
  state: State<T>
  commands: readonly Command<T, Input>[]
} {
  const unchanged = { state, commands: [] }
  if (state.type === "disposed") return unchanged
  if (event.type === "disposed")
    return {
      state: { type: "disposed", attempt: state.attempt + 1, value: state.value },
      commands: [{ type: "abort" }],
    }
  if (event.type === "suspended")
    return {
      state: { type: "waiting", reason: event.reason ?? "pending", attempt: state.attempt + 1, value: state.value },
      commands: [{ type: "abort" }],
    }

  if (event.type === "activated" || event.type === "refresh") {
    if (state.type === "waiting" && event.type === "refresh") return unchanged
    if (state.type === "saving") return { state: { ...state, refresh: true }, commands: [] }

    const attempt = state.attempt + 1

    return {
      state:
        state.type === "failed" && state.reconciling
          ? { ...state, attempt }
          : { type: "loading", attempt, value: state.value },
      commands: [{ type: "abort" }, { type: "read", attempt }],
    }
  }
  if (event.type === "save") {
    if (state.type !== "ready" && (state.type !== "failed" || state.reconciling)) return unchanged

    return {
      state: { type: "saving", attempt: state.attempt + 1, value: state.value, refresh: false },
      commands: [{ type: "write", attempt: state.attempt + 1, input: event.input }],
    }
  }
  if (event.attempt !== state.attempt || !busy(state)) return unchanged
  if (state.type === "failed")
    return {
      state: {
        type: "failed",
        reason: state.reason,
        attempt: state.attempt,
        value: event.type === "succeeded" ? event.value : state.value,
      },
      commands: event.type === "succeeded" ? [{ type: "apply", value: event.value, saved: false }] : [],
    }
  if (event.type === "failed") {
    const reason = event.reason ?? "request"
    if (state.type === "saving" && state.refresh) {
      const attempt = state.attempt + 1

      return {
        state: { type: "failed", reason, attempt, value: state.value, reconciling: true },
        commands: [{ type: "read", attempt }],
      }
    }

    return { state: { type: "failed", reason, attempt: state.attempt, value: state.value }, commands: [] }
  }

  const commands: Command<T, Input>[] = [{ type: "apply", value: event.value, saved: state.type === "saving" }]
  if (state.type === "saving" && state.refresh)
    return {
      state: { type: "loading", attempt: state.attempt + 1, value: event.value },
      commands: [...commands, { type: "read", attempt: state.attempt + 1 }],
    }

  return {
    state: { type: "ready", attempt: state.attempt, value: event.value, saved: state.type === "saving" },
    commands,
  }
}

export const busy = <T>(state: State<T>) =>
  state.type === "loading" || state.type === "saving" || (state.type === "failed" && state.reconciling === true)
export const available = <T>(state: State<T>) => state.type !== "waiting" && state.type !== "disposed"

export const unavailable = <T>(state: State<T>) =>
  state.type !== "waiting"
    ? ""
    : state.reason === "pending"
      ? "settingsUnavailable"
      : state.reason === "failed"
        ? "settingsFailed"
        : "settingsDisabled"
