import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import { Settings, type NativeStatus } from "../shared/settings"
import type definition from "../shared/plugin"

const fields = [
  ["origin", "nativeOrigin"],
  ["model", "nativeModel"],
  ["workspace", "nativeWorkspace"],
  ["directory", "nativeDirectory"],
  ["token", "nativeMember"],
] as const

export default function NativeNexusSettings() {
  const ctx = usePlugin<typeof definition>()
  const api = ctx.main(Settings)
  const ui = ctx.ui
  const [form, update] = createStore({ origin: "", model: "", workspace: "", directory: "", token: "" })
  const [status, setStatus] = createSignal<NativeStatus | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const owner = new AbortController()
  const signal = AbortSignal.any([owner.signal, ctx.signal])
  onCleanup(() => owner.abort())
  async function run(action: "status" | "pair" | "disconnect") {
    if (busy()) return
    setBusy(true)
    setError("")
    try {
      const state =
        action === "pair"
          ? await api.pairNative(form, { signal })
          : action === "disconnect"
            ? await api.disconnectNative({ signal })
            : await api.nativeStatus({ signal })
      if (signal.aborted) return
      setStatus(state)
      if (state?.origin)
        update({ origin: state.origin, model: state.model, workspace: state.workspace, directory: state.directory })
      if (action === "pair") update("token", "")
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : ctx.t("nexusFailed"))
    } finally {
      setBusy(false)
    }
  }
  onMount(() => {
    void run("status")
  })
  return (
    <Show when={status()} fallback={
      <ui.SettingsSection title={ctx.t("nativeNexus")} footer={
        <Button type="button" disabled={busy()} onClick={() => void run("status")}>{ctx.t("nativeRefresh")}</Button>
      }>
        <p data-action="sigma-nexus" role="status">{busy() ? ctx.t("nexusLoading") : error() || ctx.t("nativeUnavailable")}</p>
      </ui.SettingsSection>
    }>
      {(state) => (
        <>
          <ui.SettingsSection
            title={ctx.t("nativeNexus")}
            footer={
              <>
                <Button type="button" disabled={busy()} onClick={() => void run("status")}>
                  {ctx.t("nativeRefresh")}
                </Button>
                <Show
                  when={state().state === "unpaired"}
                  fallback={
                    <Button type="button" disabled={busy()} onClick={() => void run("disconnect")}>
                      {ctx.t("nativeDisconnect")}
                    </Button>
                  }
                >
                  <Button
                    type="button"
                    disabled={busy() || !form.origin || !form.model || !form.directory || !form.token}
                    onClick={() => void run("pair")}
                  >
                    {ctx.t("nativePair")}
                  </Button>
                </Show>
                <Show when={state().state === "ready"}>
                  <Button type="button" disabled={busy() || !form.token} onClick={() => void run("pair")}>
                    {ctx.t("nativeSaveMember")}
                  </Button>
                </Show>
                <p role="status">{error() || state().error || state().state}</p>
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
                <ui.SettingsRow id={key === "origin" ? "sigma-nexus" : undefined} title={<label for={"nexus-native-" + key}>{ctx.t(label)}</label>}>
                  <TextInput
                    id={"nexus-native-" + key}
                    type={key === "token" ? "password" : "text"}
                    autocomplete="off"
                    disabled={
                      busy() || (state().state !== "unpaired" && !(key === "token" && state().state === "ready"))
                    }
                    value={form[key]}
                    onInput={(event) => update(key, event.currentTarget.value)}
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
