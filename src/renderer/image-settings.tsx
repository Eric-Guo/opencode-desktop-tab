import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { createKeyed, createLatest, usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Settings } from "../shared/settings"
import type { ImageSettings } from "../shared/settings"
import type definition from "../shared/plugin"
import type { settingsMessages } from "../shared/copy"

export default function ImageSettingsSection() {
  const ctx = usePlugin<typeof definition>()
  const api = ctx.main(Settings)
  const ui = ctx.ui
  const [revision, setRevision] = createSignal(1)
  const [state, setState] = createStore({
    settings: undefined as ImageSettings | undefined,
    selected: "",
    dirty: false,
    busy: false,
    message: "" as keyof typeof settingsMessages.en | "",
  })
  const owner = new AbortController()
  const signal = AbortSignal.any([ctx.signal, owner.signal])
  onCleanup(() => owner.abort())

  const choices = createMemo(() => {
    const models = state.settings?.models ?? []
    const selected = state.selected
    return [
      { id: "", name: ctx.t("imageDefault") },
      ...models,
      ...(selected && !models.some((item) => item.id === selected) ? [{ id: selected, name: selected }] : []),
    ]
  })

  function apply(settings: ImageSettings, saved: boolean) {
    setState({
      settings,
      ...(!state.dirty || saved
        ? { selected: typeof settings.saved === "string" ? settings.saved : "", dirty: false }
        : {}),
      message:
        settings.saved !== null && settings.saved !== settings.selection
          ? "searchOverridden"
          : typeof settings.selection === "string" && !settings.models.some((item) => item.id === settings.selection)
            ? "imageUnavailable"
            : !settings.models.length
              ? "imageEmpty"
              : saved
                ? "imageSaved"
                : "",
    })
  }

  createLatest(revision, (_revision, signal) => {
    setState({ busy: true, message: "imageLoading" })
    return api
      .getImage({ signal })
      .then((settings) => {
        if (!signal.aborted) apply(settings, false)
      })
      .catch(() => {
        if (!signal.aborted) setState("message", "imageFailed")
      })
      .finally(() => {
        if (!signal.aborted) setState("busy", false)
      })
  })

  function save() {
    if (state.busy || !state.settings) return
    setState({ busy: true, message: "imageSaving" })
    void api
      .setImage(state.selected || null, { signal })
      .then((settings) => {
        if (!signal.aborted) apply(settings, true)
      })
      .catch(() => {
        if (!signal.aborted) setState("message", "imageFailed")
      })
      .finally(() => {
        if (!signal.aborted) setState("busy", false)
      })
  }

  const refresh = () => setRevision((value) => value + 1)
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
          if (["model.updated", "config.updated", "server.connected"].includes(details.type)) refresh()
        }),
      )
    },
  )
  onMount(() => window.addEventListener("focus", refresh))
  onCleanup(() => window.removeEventListener("focus", refresh))

  return (
    <ui.SettingsSection
      footer={
        <div class="sigma-settings-footer">
          <div class="sigma-settings-controls">
            <Button
              id="image-save"
              variant="submit"
              disabled={state.busy || !state.settings || !state.dirty}
              onClick={save}
            >
              {ctx.t("searchSave")}
            </Button>
            <Button id="image-retry" disabled={state.busy} onClick={refresh}>
              {ctx.t("retry")}
            </Button>
          </div>
          <p id="image-status" role="status" aria-live="polite">
            {state.message && ctx.t(state.message)}
          </p>
          <p>{ctx.t("imageCredentialNote")}</p>
        </div>
      }
    >
      <ui.SettingsRow
        id="sigma-image"
        title={<span id="image-title">{ctx.t("imageTitle")}</span>}
        description={ctx.t("imageDescription")}
      >
        <div id="image-model">
          <Select
            aria-labelledby="image-title"
            options={choices()}
            current={choices().find((item) => item.id === state.selected)}
            value={(item) => item.id}
            label={(item) => item.name}
            placement="bottom-end"
            gutter={6}
            disabled={state.busy || !state.settings}
            onSelect={(item) => item && setState({ selected: item.id, dirty: true })}
          />
        </div>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("imageEffective")}>
        <span id="image-effective" class="sigma-settings-value">
          {state.settings?.selection === false
            ? ctx.t("imageDisabled")
            : state.settings?.selection || ctx.t("imageAutomatic")}
        </span>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchFile")}>
        <code id="image-file" class="sigma-settings-value">
          {state.settings?.file}
        </code>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchSource")}>
        <code id="image-source" class="sigma-settings-value">
          {state.settings?.source ?? "—"}
        </code>
      </ui.SettingsRow>
    </ui.SettingsSection>
  )
}
