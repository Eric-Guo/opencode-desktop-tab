import { createMemo } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import type { ImageSettings } from "../shared/settings"
import type definition from "../shared/plugin"
import { createSettingsSection } from "./section"

export default function ImageSettingsSection() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [draft, edit] = ctx.storage.memory("image-draft", { initial: { selected: "", dirty: false } })
  const section = createSettingsSection<ImageSettings, string | null>({
    section: "image",
    read: (api, signal) => api.getImage({ signal }),
    write: (api, value, signal) => api.setImage(value, { signal }),
    apply(settings, saved) {
      if (draft.dirty && !saved) return
      edit((draft) => {
        draft.selected = typeof settings.saved === "string" ? settings.saved : ""
        draft.dirty = false
      })
    },
  })
  const choices = createMemo(() => {
    const models = section.value()?.models ?? []
    return [
      { id: "", name: ctx.t("imageDefault") },
      ...models,
      ...(draft.selected && !models.some((item) => item.id === draft.selected)
        ? [{ id: draft.selected, name: draft.selected }]
        : []),
    ]
  })
  const message = () => {
    const state = section.state()
    if (state.type === "waiting")
      return state.reason === "pending"
        ? "settingsUnavailable"
        : state.reason === "failed"
          ? "settingsFailed"
          : "settingsDisabled"
    if (state.type === "loading") return "imageLoading"
    if (state.type === "saving") return "imageSaving"
    if (state.type === "failed") return "imageFailed"
    if (!state.value) return ""
    if (state.value.saved !== null && state.value.saved !== state.value.selection) return "searchOverridden"
    if (
      typeof state.value.selection === "string" &&
      !state.value.models.some((item) => item.id === state.value?.selection)
    )
      return "imageUnavailable"
    if (!state.value.models.length) return "imageEmpty"
    return state.type === "ready" && state.saved ? "imageSaved" : ""
  }
  const save = () => section.save(draft.selected || null)

  return (
    <ui.SettingsSection
      footer={
        <div class="sigma-settings-footer">
          <div class="sigma-settings-controls">
            <Button
              id="image-save"
              variant="submit"
              disabled={!section.available() || section.busy() || !section.value() || !draft.dirty}
              onClick={save}
            >
              {ctx.t("searchSave")}
            </Button>
            <Button id="image-retry" disabled={!section.available() || section.busy()} onClick={section.refresh}>
              {ctx.t("retry")}
            </Button>
          </div>
          <p id="image-status" role="status" aria-live="polite">
            {message() && ctx.t(message())}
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
            current={choices().find((item) => item.id === draft.selected)}
            value={(item) => item.id}
            label={(item) => item.name}
            placement="bottom-end"
            gutter={6}
            disabled={!section.available() || section.busy() || !section.value()}
            onSelect={(item) =>
              item &&
              edit((draft) => {
                draft.selected = item.id
                draft.dirty = true
              })
            }
          />
        </div>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("imageEffective")}>
        <span id="image-effective" class="sigma-settings-value">
          {section.value()?.selection === false
            ? ctx.t("imageDisabled")
            : section.value()?.selection || ctx.t("imageAutomatic")}
        </span>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchFile")}>
        <code id="image-file" class="sigma-settings-value">
          {section.value()?.file}
        </code>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchSource")}>
        <code id="image-source" class="sigma-settings-value">
          {section.value()?.source ?? "—"}
        </code>
      </ui.SettingsRow>
    </ui.SettingsSection>
  )
}
