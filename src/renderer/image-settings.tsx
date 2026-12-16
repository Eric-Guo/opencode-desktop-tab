import { createMemo } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { ImageSettings } from "../shared/settings"
import type definition from "../shared/plugin"
import { ConfigSettingsSection } from "./config-settings"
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
      { value: "", label: ctx.t("imageDefault") },
      ...models.map((item) => ({ value: item.id, label: item.name })),
      ...(draft.selected && !models.some((item) => item.id === draft.selected)
        ? [{ value: draft.selected, label: draft.selected }]
        : []),
    ]
  })
  const message = () => {
    const state = section.state()
    const unavailable = section.unavailable()
    if (unavailable) return unavailable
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
  const disabled = () => !section.available() || section.busy() || !section.value()
  const save = () => section.save(draft.selected || null)

  return (
    <ConfigSettingsSection
      prefix="image"
      effectiveTitle="imageEffective"
      effective={
        section.value()?.selection === false
          ? ctx.t("imageDisabled")
          : section.value()?.selection || ctx.t("imageAutomatic")
      }
      configuration={section.value()}
      status={message()}
      note={<p>{ctx.t("imageCredentialNote")}</p>}
      saveDisabled={disabled() || !draft.dirty}
      retryDisabled={!section.available() || section.busy()}
      save={save}
      retry={section.refresh}
    >
      <ui.SettingsRow
        id="sigma-image"
        title={<span id="image-title">{ctx.t("imageTitle")}</span>}
        description={ctx.t("imageDescription")}
      >
        <div id="image-model">
          <ui.Select
            label={ctx.t("imageTitle")}
            options={choices()}
            value={draft.selected}
            disabled={disabled()}
            onChange={(value) =>
              edit((draft) => {
                draft.selected = value
                draft.dirty = true
              })
            }
          />
        </div>
      </ui.SettingsRow>
    </ConfigSettingsSection>
  )
}
