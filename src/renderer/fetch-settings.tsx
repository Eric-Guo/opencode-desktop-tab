import { usePlugin } from "@opencode/plugin/gui"
import { ConfigWebFetch } from "@opencode/schema/config/webfetch"
import type definition from "../shared/plugin"
import type { FetchSettings } from "../shared/settings"
import { ConfigSettingsSection } from "./config-settings"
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
    <ConfigSettingsSection
      prefix="fetch"
      effectiveTitle="searchEffective"
      effective={name(section.value()?.selection)}
      configuration={section.value()}
      status={message()}
      saveDisabled={disabled() || !draft.dirty}
      retryDisabled={!section.available() || section.busy()}
      save={() => section.save(draft.selected)}
      retry={section.refresh}
    >
      <ui.SettingsRow
        id="sigma-fetch"
        title={<span id="fetch-title">{ctx.t("fetchTitle")}</span>}
        description={<span id="fetch-description">{ctx.t("fetchDescription")}</span>}
      >
        <div id="fetch-provider" role="group" aria-labelledby="fetch-title" aria-describedby="fetch-description">
          <ui.Select
            label={ctx.t("fetchTitle")}
            options={ConfigWebFetch.Provider.literals.map((provider) => ({ value: provider, label: name(provider) }))}
            value={draft.selected}
            disabled={disabled()}
            onChange={(provider) =>
              edit((draft) => {
                draft.selected = provider
                draft.dirty = true
              })
            }
          />
        </div>
      </ui.SettingsRow>
    </ConfigSettingsSection>
  )
}
