import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Schema } from "effect"
import { SearchProvider } from "../shared/settings"
import type { SearchSettings } from "../shared/settings"
import type definition from "../shared/plugin"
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
    if (state.type === "waiting")
      return state.reason === "pending"
        ? "settingsUnavailable"
        : state.reason === "failed"
          ? "settingsFailed"
          : "settingsDisabled"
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
    <ui.SettingsSection
      footer={
        <div class="sigma-settings-footer">
          <div class="sigma-settings-controls">
            <Button
              id="save"
              variant="submit"
              disabled={section.busy() || !available() || !draft.selected}
              onClick={() => save()}
            >
              {ctx.t("searchSave")}
            </Button>
            <Button id="retry" disabled={!section.available() || section.busy()} onClick={() => section.refresh()}>
              {ctx.t("retry")}
            </Button>
          </div>
          <p id="status" role="status" aria-live="polite">
            {message() && ctx.t(message())}
          </p>
          <p id="search-credentials">{ctx.t("searchCredentialNote")}</p>
        </div>
      }
    >
      <ui.SettingsRow
        id="sigma-search"
        title={<span id="search-title">{ctx.t("searchTitle")}</span>}
        description={<span id="search-description">{ctx.t("searchDescription")}</span>}
      >
        <div id="provider" role="group" aria-labelledby="search-title" aria-describedby="search-description">
          <Select
            aria-labelledby="search-title"
            options={[...(section.value()?.providers ?? [])]}
            current={section.value()?.providers.find((provider) => provider.id === draft.selected)}
            value={(provider) => provider.id}
            label={(provider) => provider.name}
            placement="bottom-end"
            gutter={6}
            disabled={section.busy() || !available()}
            onSelect={(provider) =>
              provider &&
              edit((draft) => {
                draft.selected = provider.id
                draft.dirty = true
              })
            }
          />
        </div>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchEffective")}>
        <span id="effective" class="sigma-settings-value">
          {section.value()?.selection || "—"}
        </span>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchFile")}>
        <code id="file" class="sigma-settings-value">
          {section.value()?.file}
        </code>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchSource")}>
        <code id="source" class="sigma-settings-value">
          {section.value()?.source ?? "—"}
        </code>
      </ui.SettingsRow>
    </ui.SettingsSection>
  )
}
