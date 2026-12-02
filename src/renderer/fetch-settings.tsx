import { usePlugin } from "@opencode/plugin/gui"
import { ConfigWebFetch } from "@opencode/schema/config/webfetch"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import type definition from "../shared/plugin"
import type { FetchSettings } from "../shared/settings"
import { createSettingsSection } from "./section"

export default function FetchSettingsSection() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [draft, edit] = ctx.storage.memory<{ selected: ConfigWebFetch.Provider; dirty: boolean }>("fetch-draft", {
    initial: { selected: "direct", dirty: false },
  })
  const section = createSettingsSection<FetchSettings, ConfigWebFetch.Provider>({
    section: "fetch",
    read: (api, signal) => api.getFetch({ signal }),
    write: (api, provider, signal) => api.setFetch(provider, { signal }),
    apply(settings, saved) {
      if (draft.dirty && !saved) return

      edit((draft) => {
        draft.selected = settings.saved ?? settings.selection
        draft.dirty = false
      })
    },
  })
  const name = (provider?: ConfigWebFetch.Provider) => (provider ? ctx.t(`fetchProvider.${provider}`) : "—")
  const message = () => {
    const state = section.state()
    const unavailable = section.unavailable()
    if (unavailable) return unavailable
    if (state.type === "loading") return "fetchLoading"
    if (state.type === "saving") return "fetchSaving"
    if (state.type === "failed") return "fetchFailed"
    if (state.value?.saved && state.value.saved !== state.value.selection) return "searchOverridden"
    return state.type === "ready" && state.saved ? "fetchSaved" : ""
  }
  const disabled = () => !section.available() || section.busy() || !section.value()

  return (
    <ui.SettingsSection
      footer={
        <div class="sigma-settings-footer">
          <div class="sigma-settings-controls">
            <Button
              id="fetch-save"
              variant="submit"
              disabled={disabled() || !draft.dirty}
              onClick={() => section.save(draft.selected)}
            >
              {ctx.t("searchSave")}
            </Button>
            <Button id="fetch-retry" disabled={!section.available() || section.busy()} onClick={section.refresh}>
              {ctx.t("retry")}
            </Button>
          </div>
          <p id="fetch-status" role="status" aria-live="polite">
            {message() && ctx.t(message())}
          </p>
        </div>
      }
    >
      <ui.SettingsRow
        id="sigma-fetch"
        title={<span id="fetch-title">{ctx.t("fetchTitle")}</span>}
        description={<span id="fetch-description">{ctx.t("fetchDescription")}</span>}
      >
        <div id="fetch-provider" role="group" aria-labelledby="fetch-title" aria-describedby="fetch-description">
          <Select
            aria-labelledby="fetch-title"
            options={[...ConfigWebFetch.Provider.literals]}
            current={draft.selected}
            label={name}
            placement="bottom-end"
            gutter={6}
            disabled={disabled()}
            onSelect={(provider) =>
              provider &&
              edit((draft) => {
                draft.selected = provider
                draft.dirty = true
              })
            }
          />
        </div>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchEffective")}>
        <span id="fetch-effective" class="sigma-settings-value">
          {name(section.value()?.selection)}
        </span>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchFile")}>
        <code id="fetch-file" class="sigma-settings-value">
          {section.value()?.file}
        </code>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchSource")}>
        <code id="fetch-source" class="sigma-settings-value">
          {section.value()?.source ?? "—"}
        </code>
      </ui.SettingsRow>
    </ui.SettingsSection>
  )
}
