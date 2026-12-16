import { usePlugin } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { SearchProvider } from "../shared/settings"
import type { SearchSettings } from "../shared/settings"
import type definition from "../shared/plugin"
import { ConfigSettingsSection } from "./config-settings"
import { createSettingsSection } from "./section"

export default function SearchSettingsSection() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [draft, edit] = ctx.storage.memory("search-draft", { initial: { selected: "", dirty: false } })
  const section = createSettingsSection<SearchSettings, SearchProvider>({
    section: "search",
    read: (api, signal) => api.get({ signal }),
    write: (api, value, signal) => api.set(value, { signal }),
    apply(settings, saved) {
      if (draft.dirty && !saved) return
      const selected = typeof settings.saved === "string" ? settings.saved : settings.selection
      edit((draft) => {
        draft.selected = settings.providers.some((item) => item.id === selected) ? String(selected) : ""
        draft.dirty = false
      })
    },
  })
  const available = () => section.available() && Boolean(section.value()?.providers.length)
  const message = () => {
    const state = section.state()
    const unavailable = section.unavailable()
    if (unavailable) return unavailable
    if (state.type === "loading") return "searchLoading"
    if (state.type === "saving") return "searchSaving"
    if (state.type === "failed") return "searchFailed"
    if (!state.value?.providers.length) return "searchEmpty"
    if (state.value.saved !== null && state.value.saved !== state.value.selection) return "searchOverridden"
    return state.type === "ready" && state.saved ? "searchSaved" : ""
  }
  const save = () => {
    if (Schema.is(SearchProvider)(draft.selected)) section.save(draft.selected)
  }

  return (
    <ConfigSettingsSection
      effectiveTitle="searchEffective"
      effective={section.value()?.selection || "—"}
      configuration={section.value()}
      status={message()}
      note={<p id="search-credentials">{ctx.t("searchCredentialNote")}</p>}
      saveDisabled={section.busy() || !available() || !draft.selected}
      retryDisabled={!section.available() || section.busy()}
      save={save}
      retry={section.refresh}
    >
      <ui.SettingsRow
        id="sigma-search"
        title={<span id="search-title">{ctx.t("searchTitle")}</span>}
        description={<span id="search-description">{ctx.t("searchDescription")}</span>}
      >
        <div id="provider" role="group" aria-labelledby="search-title" aria-describedby="search-description">
          <ui.Select
            label={ctx.t("searchTitle")}
            options={section.value()?.providers.map((provider) => ({ value: provider.id, label: provider.name })) ?? []}
            value={draft.selected}
            disabled={section.busy() || !available()}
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
