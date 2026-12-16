import { For, Show, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import type { NativeStatus, NativeSetup } from "../shared/settings"
import type definition from "../shared/plugin"
import { createSettingsSection, SettingsFailure } from "./section"

const fields = [
  ["origin", "nativeOrigin"],
  ["model", "nativeModel"],
  ["workspace", "nativeWorkspace"],
  ["directory", "nativeDirectory"],
  ["token", "nativeMember"],
] as const

type Action = { action: "pair"; setup: typeof NativeSetup.Type } | { action: "disconnect" }

export default function NativeNexusSettings() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [form, update] = ctx.storage.memory("native-draft", {
    initial: { origin: "", model: "", workspace: "", directory: "", dirty: false },
  })
  const [secret, setSecret] = createStore({ token: "" })
  const section = createSettingsSection<NativeStatus | null, Action>({
    section: "nexus",
    read: (api, signal) => api.nativeStatus({ signal }),
    write: async (api, input, signal) => {
      if (input.action === "disconnect") return api.disconnectNative({ signal })

      const result = await api.pairNative(input.setup, { signal })
      if ("_tag" in result) throw new SettingsFailure(result.reason)
      return result
    },
    apply(state, saved) {
      if (saved) setSecret("token", "")
      if (!state?.origin || (form.dirty && !saved)) return
      update((draft) => {
        draft.origin = state.origin
        draft.model = state.model
        draft.workspace = state.workspace
        draft.directory = state.directory
        draft.dirty = false
      })
    },
  })
  onCleanup(() => setSecret("token", ""))
  const change = (key: (typeof fields)[number][0], value: string) => {
    if (key === "token") return setSecret("token", value)
    update((draft) => {
      draft[key] = value
      draft.dirty = true
    })
  }
  const pair = () =>
    section.save({
      action: "pair",
      setup: {
        origin: form.origin,
        model: form.model,
        workspace: form.workspace,
        directory: form.directory,
        token: secret.token,
      },
    })
  const error = () => {
    const state = section.state()
    if (state.type === "failed")
      return ctx.t(state.reason === "request" || state.reason === "invalid" ? "nexusFailed" : state.reason)

    const unavailable = section.unavailable()
    return unavailable ? ctx.t(unavailable) : ""
  }
  return (
    <Show
      when={section.value()}
      fallback={
        <ui.SettingsSection
          title={ctx.t("nativeNexus")}
          footer={
            <Button type="button" disabled={section.busy() || !section.available()} onClick={() => section.refresh()}>
              {ctx.t("nativeRefresh")}
            </Button>
          }
        >
          <p data-action="sigma-nexus" role="status">
            {section.busy() ? ctx.t("nexusLoading") : error() || ctx.t("nativeUnavailable")}
          </p>
        </ui.SettingsSection>
      }
    >
      {(state) => (
        <>
          <ui.SettingsSection
            title={ctx.t("nativeNexus")}
            footer={
              <>
                <Button
                  type="button"
                  disabled={section.busy() || !section.available()}
                  onClick={() => section.refresh()}
                >
                  {ctx.t("nativeRefresh")}
                </Button>
                <Show
                  when={state().state === "unpaired"}
                  fallback={
                    <Button
                      type="button"
                      disabled={section.busy() || !section.available()}
                      onClick={() => section.save({ action: "disconnect" })}
                    >
                      {ctx.t("nativeDisconnect")}
                    </Button>
                  }
                >
                  <Button
                    type="button"
                    disabled={
                      section.busy() ||
                      !section.available() ||
                      !form.origin ||
                      !form.model ||
                      !form.directory ||
                      !secret.token
                    }
                    onClick={() => pair()}
                  >
                    {ctx.t("nativePair")}
                  </Button>
                </Show>
                <Show when={state().state === "ready"}>
                  <Button
                    type="button"
                    disabled={section.busy() || !section.available() || !secret.token}
                    onClick={() => pair()}
                  >
                    {ctx.t("nativeSaveMember")}
                  </Button>
                </Show>
                <p role="status">
                  {error() || (state().error ? ctx.t("nexusFailed") : ctx.t(`nativeState.${state().state}`))}
                </p>
                <Show when={state().pairing}>
                  {(pairing) => (
                    <a href={pairing().url} target="_blank" rel="noreferrer">
                      {ctx.t("nativeVerify")} ({pairing().code})
                    </a>
                  )}
                </Show>
              </>
            }
          >
            <For each={fields}>
              {([key, label]) => (
                <ui.SettingsRow
                  id={key === "origin" ? "sigma-nexus" : undefined}
                  title={<label for={"nexus-native-" + key}>{ctx.t(label)}</label>}
                >
                  <TextInput
                    id={"nexus-native-" + key}
                    type={key === "token" ? "password" : "text"}
                    autocomplete="off"
                    disabled={
                      section.busy() ||
                      !section.available() ||
                      (state().state !== "unpaired" && !(key === "token" && state().state === "ready"))
                    }
                    value={key === "token" ? secret.token : form[key]}
                    onInput={(event) => change(key, event.currentTarget.value)}
                  />
                </ui.SettingsRow>
              )}
            </For>
          </ui.SettingsSection>
        </>
      )}
    </Show>
  )
}
