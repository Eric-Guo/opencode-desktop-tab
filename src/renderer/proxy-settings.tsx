import { Show, createMemo } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import type { DesktopProxySettings, DesktopProxyResult } from "@opencode/desktop/extension"
import type definition from "../shared/plugin"
import { createSettingsSection, SettingsFailure } from "./section"

export default function ProxySettingsSection() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [draft, edit] = ctx.storage.memory("proxy-draft", {
    initial: { mode: "default" as DesktopProxySettings["mode"], url: "", bypass: "", dirty: false },
  })
  const section = createSettingsSection<DesktopProxyResult | null, DesktopProxySettings | "restart">({
    section: "proxy",
    read: async (api, signal) => {
      const value = await api.getProxy({ signal })
      return value && { ok: true, value }
    },
    write: async (api, value, signal) => {
      if (value !== "restart") {
        const result = await api.setProxy(value, { signal })
        if (result && !result.ok) throw new SettingsFailure(result.error === "invalid" ? "invalid" : "request")
        return result
      }
      await api.restart({ signal })
      const status = await api.getProxy({ signal })
      return status && { ok: true, value: status }
    },
    apply(result, saved) {
      if (!result?.ok || (draft.dirty && !saved)) return
      edit((draft) => {
        draft.mode = result.value.settings.mode
        draft.url = result.value.settings.mode === "manual" ? result.value.settings.url : ""
        draft.bypass = result.value.settings.mode === "manual" ? result.value.settings.bypass : ""
        draft.dirty = false
      })
    },
  })
  const status = () => {
    const result = section.value()
    return result?.ok ? result.value : undefined
  }
  const available = () => section.available() && Boolean(status())
  const proxyModes = createMemo(
    () =>
      [
        { id: "default", name: ctx.t("proxyDefault") },
        { id: "manual", name: ctx.t("proxyManual") },
        { id: "direct", name: ctx.t("proxyDirect") },
      ] satisfies { id: DesktopProxySettings["mode"]; name: string }[],
  )
  const message = () => {
    const state = section.state()
    if (state.type === "waiting")
      return state.reason === "pending"
        ? "settingsUnavailable"
        : state.reason === "failed"
          ? "settingsFailed"
          : "settingsDisabled"
    if (state.type === "loading") return "proxyLoading"
    if (state.type === "saving") return "proxySaving"
    if (state.type === "failed") return state.reason === "invalid" ? "proxyInvalid" : "proxyFailed"
    if (!state.value) return "proxyUnavailable"
    if (!state.value.ok) return state.value.error === "invalid" ? "proxyInvalid" : "proxyFailed"
    if (state.value.value.restartRequired) return "proxyPending"
    return state.type === "ready" && state.saved ? "proxySaved" : ""
  }
  const change = (key: "url" | "bypass", value: string) =>
    edit((draft) => {
      draft[key] = value
      draft.dirty = true
    })
  const save = () =>
    section.save(
      draft.mode === "manual" ? { mode: "manual", url: draft.url, bypass: draft.bypass } : { mode: draft.mode },
    )
  const restart = () => section.save("restart")

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <ui.SettingsSection
        title={ctx.t("proxyTitle")}
        footer={
          <div class="sigma-settings-footer">
            <div class="sigma-settings-controls">
              <Button
                id="proxy-save"
                type="submit"
                variant="submit"
                disabled={
                  section.busy() || !available() || !draft.dirty || (draft.mode === "manual" && !draft.url.trim())
                }
              >
                {ctx.t("proxySave")}
              </Button>
              <Button
                id="proxy-retry"
                type="button"
                disabled={!section.available() || section.busy()}
                onClick={() => section.refresh()}
              >
                {ctx.t("retry")}
              </Button>
              <Show when={status()?.restartRequired}>
                <Button
                  id="proxy-restart"
                  type="button"
                  disabled={!section.available() || section.busy() || draft.dirty}
                  onClick={restart}
                >
                  {ctx.t("proxyRestart")}
                </Button>
              </Show>
            </div>
            <p id="proxy-status" role="status" aria-live="polite">
              {message() && ctx.t(message())}
            </p>
            <p>{ctx.t("proxyRestartNote")}</p>
          </div>
        }
      >
        <ui.SettingsRow
          id="sigma-proxy"
          title={<span id="proxy-mode-title">{ctx.t("proxyMode")}</span>}
          description={ctx.t("proxyDescription")}
        >
          <div id="proxy-mode">
            <Select
              aria-labelledby="proxy-mode-title"
              options={proxyModes()}
              current={proxyModes().find((mode) => mode.id === draft.mode)}
              value={(mode) => mode.id}
              label={(mode) => mode.name}
              placement="bottom-end"
              gutter={6}
              disabled={section.busy() || !available()}
              onSelect={(mode) =>
                mode &&
                edit((draft) => {
                  draft.mode = mode.id
                  draft.dirty = true
                })
              }
            />
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow
          title={<label for="proxy-url">{ctx.t("proxyUrl")}</label>}
          description={<span id="proxy-url-hint">{ctx.t("proxyUrlHint")}</span>}
        >
          <div class="sigma-settings-field">
            <TextInput
              id="proxy-url"
              type="url"
              autocomplete="off"
              spellcheck={false}
              aria-describedby="proxy-url-hint"
              placeholder={ctx.t("proxyUrlPlaceholder")}
              value={draft.url}
              disabled={section.busy() || !available() || draft.mode !== "manual"}
              onInput={(event) => change("url", event.currentTarget.value)}
            />
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow
          title={<label for="proxy-bypass">{ctx.t("proxyBypass")}</label>}
          description={<span id="proxy-bypass-hint">{ctx.t("proxyBypassHint")}</span>}
        >
          <div class="sigma-settings-field">
            <TextInput
              id="proxy-bypass"
              autocomplete="off"
              spellcheck={false}
              aria-describedby="proxy-bypass-hint"
              placeholder={ctx.t("proxyBypassPlaceholder")}
              value={draft.bypass}
              disabled={section.busy() || !available() || draft.mode !== "manual"}
              onInput={(event) => change("bypass", event.currentTarget.value)}
            />
          </div>
        </ui.SettingsRow>
      </ui.SettingsSection>
    </form>
  )
}
