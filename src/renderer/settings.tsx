import NativeNexusSettings from "./nexus-native"
import ImageSettingsSection from "./image-settings"
import { Show, createMemo, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { createLatest, usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import { Schema } from "effect"
import { Settings, SearchProvider } from "../shared/settings"
import type { NexusStatus, SearchSettings } from "../shared/settings"
import type definition from "../shared/plugin"
import type { DesktopProxySettings } from "@opencode/desktop/extension"
import type { settingsMessages } from "../shared/copy"

export default function SigmaSettings() {
  const ctx = usePlugin<typeof definition>()
  const live = ctx.use(Settings)
  const generation = createMemo(() => {
    const current = live()

    return current.status === "active" ? current.generation : undefined
  })

  return (
    <Show when={generation()} keyed>
      {(_generation) => <SettingsForm />}
    </Show>
  )
}

function SettingsForm() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const api = ctx.main(Settings)

  const proxyModes = createMemo(
    () =>
      [
        { id: "default", name: ctx.t("proxyDefault") },
        { id: "manual", name: ctx.t("proxyManual") },
        { id: "direct", name: ctx.t("proxyDirect") },
      ] satisfies { id: DesktopProxySettings["mode"]; name: string }[],
  )

  const owner = new AbortController()
  const signal = AbortSignal.any([ctx.signal, owner.signal])
  const [reads, setReads] = createStore({ search: 1, proxy: 1 })

  onCleanup(() => owner.abort())
  const [state, setState] = createStore({
    search: undefined as SearchSettings | undefined,
    selected: "",
    busy: false,
    available: false,
    message: "" as keyof typeof settingsMessages.en | "",
    proxy: {
      mode: "default" as DesktopProxySettings["mode"],
      url: "",
      bypass: "",
      busy: false,
      dirty: false,
      available: false,
      restart: false,
      message: "" as keyof typeof settingsMessages.en | "",
    },
  })

  function applySearch(settings: SearchSettings, saved: boolean) {
    const selected = typeof settings.saved === "string" ? settings.saved : settings.selection

    setState({
      search: settings,
      selected: settings.providers.some((item) => item.id === selected) ? String(selected) : "",
      available: settings.providers.length > 0,
      message: !settings.providers.length
        ? "searchEmpty"
        : settings.saved !== null && settings.saved !== settings.selection
          ? "searchOverridden"
          : saved
            ? "searchSaved"
            : "",
    })
  }

  // Reads hydrate editable controls; createLatest cancels them with this provider generation and page.
  createLatest(
    () => reads.search,
    (_revision, signal) => {
      setState({ busy: true, available: false, message: "searchLoading" })

      return api
        .get({ signal })
        .then((settings) => {
          if (!signal.aborted) applySearch(settings, false)
        })
        .catch(() => {
          if (!signal.aborted) setState("message", "searchFailed")
        })
        .finally(() => {
          if (!signal.aborted) setState("busy", false)
        })
    },
  )

  function load(provider?: string) {
    if (state.busy) return
    if (provider === undefined) return setReads("search", (value) => value + 1)
    if (!Schema.is(SearchProvider)(provider)) return

    setState({ busy: true, available: false, message: "searchSaving" })
    void api
      .set(provider, { signal })
      .then((settings) => {
        if (!signal.aborted) applySearch(settings, true)
      })
      .catch(() => {
        if (!signal.aborted) setState("message", "searchFailed")
      })
      .finally(() => {
        if (!signal.aborted) setState("busy", false)
      })
  }

  function applyProxy(result: Awaited<ReturnType<typeof api.setProxy>>, saved: boolean) {
    if (!result) {
      setState("proxy", { available: false, restart: false, message: "proxyUnavailable" })

      return
    }
    if (!result.ok) {
      setState("proxy", "message", result.error === "invalid" ? "proxyInvalid" : "proxyFailed")

      return
    }

    setState("proxy", {
      mode: result.value.settings.mode,
      url: result.value.settings.mode === "manual" ? result.value.settings.url : "",
      bypass: result.value.settings.mode === "manual" ? result.value.settings.bypass : "",
      available: true,
      dirty: false,
      restart: result.value.restartRequired,
      message: result.value.restartRequired ? "proxyPending" : saved ? "proxySaved" : "",
    })
  }

  createLatest(
    () => reads.proxy,
    (_revision, signal) => {
      setState("proxy", { busy: true, message: "proxyLoading" })

      return api
        .getProxy({ signal })
        .then((value) => {
          if (!signal.aborted) applyProxy(value && { ok: true, value }, false)
        })
        .catch(() => {
          if (!signal.aborted) setState("proxy", "message", "proxyFailed")
        })
        .finally(() => {
          if (!signal.aborted) setState("proxy", "busy", false)
        })
    },
  )

  function loadProxy(update = false) {
    if (state.proxy.busy || (!update && state.proxy.dirty)) return
    if (!update) return setReads("proxy", (value) => value + 1)

    setState("proxy", { busy: true, message: "proxySaving" })
    void api
      .setProxy(
        state.proxy.mode === "manual"
          ? { mode: "manual", url: state.proxy.url, bypass: state.proxy.bypass }
          : { mode: state.proxy.mode },
        { signal },
      )
      .then((result) => {
        if (!signal.aborted) applyProxy(result, true)
      })
      .catch(() => {
        if (!signal.aborted) setState("proxy", "message", "proxyFailed")
      })
      .finally(() => {
        if (!signal.aborted) setState("proxy", "busy", false)
      })
  }

  function restart() {
    if (state.proxy.busy || state.proxy.dirty) return

    setState("proxy", { busy: true, message: "proxyRestarting" })
    void api.restart({ signal }).catch(() => {
      if (!signal.aborted) setState("proxy", { busy: false, message: "proxyFailed" })
    })
  }

  const refresh = () => {
    load()
    loadProxy()
  }

  onMount(() => {
    window.addEventListener("focus", refresh)
  })
  onCleanup(() => window.removeEventListener("focus", refresh))

  return (
    <div class="sigma-settings">
      <ui.SettingsLayout title={ctx.t("sigmaSettings")}>
        <ui.SettingsSection
          footer={
            <div class="sigma-settings-footer">
              <div class="sigma-settings-controls">
                <Button
                  id="save"
                  variant="submit"
                  disabled={state.busy || !state.available || !state.selected}
                  onClick={() => load(state.selected)}
                >
                  {ctx.t("searchSave")}
                </Button>
                <Button id="retry" disabled={state.busy} onClick={() => load()}>
                  {ctx.t("retry")}
                </Button>
              </div>
              <p id="status" role="status" aria-live="polite">
                {state.message && ctx.t(state.message)}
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
                options={[...(state.search?.providers ?? [])]}
                current={state.search?.providers.find((provider) => provider.id === state.selected)}
                value={(provider) => provider.id}
                label={(provider) => provider.name}
                placement="bottom-end"
                gutter={6}
                disabled={state.busy || !state.available}
                onSelect={(provider) => provider && setState("selected", provider.id)}
              />
            </div>
          </ui.SettingsRow>
          <ui.SettingsRow title={ctx.t("searchEffective")}>
            <span id="effective" class="sigma-settings-value">
              {state.search?.selection || "—"}
            </span>
          </ui.SettingsRow>
          <ui.SettingsRow title={ctx.t("searchFile")}>
            <code id="file" class="sigma-settings-value">
              {state.search?.file}
            </code>
          </ui.SettingsRow>
          <ui.SettingsRow title={ctx.t("searchSource")}>
            <code id="source" class="sigma-settings-value">
              {state.search?.source ?? "—"}
            </code>
          </ui.SettingsRow>
        </ui.SettingsSection>
        <ImageSettingsSection />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            loadProxy(true)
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
                      state.proxy.busy ||
                      !state.proxy.available ||
                      !state.proxy.dirty ||
                      (state.proxy.mode === "manual" && !state.proxy.url.trim())
                    }
                  >
                    {ctx.t("proxySave")}
                  </Button>
                  <Button
                    id="proxy-retry"
                    type="button"
                    disabled={state.proxy.busy || state.proxy.dirty}
                    onClick={() => loadProxy()}
                  >
                    {ctx.t("retry")}
                  </Button>
                  <Show when={state.proxy.restart}>
                    <Button
                      id="proxy-restart"
                      type="button"
                      disabled={state.proxy.busy || state.proxy.dirty}
                      onClick={restart}
                    >
                      {ctx.t("proxyRestart")}
                    </Button>
                  </Show>
                </div>
                <p id="proxy-status" role="status" aria-live="polite">
                  {state.proxy.message && ctx.t(state.proxy.message)}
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
                  current={proxyModes().find((mode) => mode.id === state.proxy.mode)}
                  value={(mode) => mode.id}
                  label={(mode) => mode.name}
                  placement="bottom-end"
                  gutter={6}
                  disabled={state.proxy.busy || !state.proxy.available}
                  onSelect={(mode) => mode && setState("proxy", { mode: mode.id, dirty: true, message: "" })}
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
                  value={state.proxy.url}
                  disabled={state.proxy.busy || !state.proxy.available || state.proxy.mode !== "manual"}
                  onInput={(event) => setState("proxy", { url: event.currentTarget.value, dirty: true, message: "" })}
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
                  value={state.proxy.bypass}
                  disabled={state.proxy.busy || !state.proxy.available || state.proxy.mode !== "manual"}
                  onInput={(event) =>
                    setState("proxy", { bypass: event.currentTarget.value, dirty: true, message: "" })
                  }
                />
              </div>
            </ui.SettingsRow>
          </ui.SettingsSection>
        </form>
        <NativeNexusSettings><NexusSettingsForm /></NativeNexusSettings>
      </ui.SettingsLayout>
    </div>
  )
}

function NexusSettingsForm() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const api = ctx.main(Settings)
  const owner = new AbortController()
  const signal = AbortSignal.any([ctx.signal, owner.signal])
  const [state, setState] = createStore({
    revision: 0,
    status: undefined as NexusStatus | undefined,
    home: "",
    token: "",
    clear: false,
    dirty: false,
    busy: false,
    message: "" as keyof typeof settingsMessages.en | "",
  })

  onCleanup(() => owner.abort())

  function apply(status: NexusStatus, saved: boolean) {
    setState({ status, home: status.home, token: "", clear: false, dirty: false, message: saved ? "nexusSaved" : "" })
  }

  createLatest(
    () => state.revision,
    (_revision, signal) => {
      setState({ busy: true, message: "nexusLoading" })

      return api
        .getNexus({ signal })
        .then((status) => {
          if (!signal.aborted) apply(status, false)
        })
        .catch(() => {
          if (!signal.aborted) setState("message", "nexusFailed")
        })
        .finally(() => {
          if (!signal.aborted) setState("busy", false)
        })
    },
  )

  function save(reset = false) {
    if (state.busy) return

    setState({ busy: true, message: "nexusSaving" })
    const result = reset
      ? api.resetNexus({ signal })
      : api.setNexus(
          { home: state.home, ...(state.clear ? { token: null } : state.token.trim() ? { token: state.token } : {}) },
          { signal },
        )

    void result
      .then((result) => {
        if (signal.aborted) return
        if (result.ok) return apply(result.value, true)

        setState(
          "message",
          result.error === "home"
            ? "nexusInvalidHome"
            : result.error === "encryption"
              ? "nexusEncryption"
              : "nexusFailed",
        )
      })
      .catch(() => {
        if (!signal.aborted) setState("message", "nexusFailed")
      })
      .finally(() => {
        if (!signal.aborted) setState("busy", false)
      })
  }

  const refresh = () => {
    if (!state.busy && !state.dirty) setState("revision", (value) => value + 1)
  }

  onMount(() => window.addEventListener("focus", refresh))
  onCleanup(() => window.removeEventListener("focus", refresh))

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <ui.SettingsSection
        title={ctx.t("nexusTitle")}
        footer={
          <div class="sigma-settings-footer">
            <div class="sigma-settings-controls">
              <Button
                id="nexus-clear-token"
                type="button"
                disabled={state.busy || !state.status?.savedToken}
                onClick={() => setState({ clear: !state.clear, token: "", dirty: true, message: "" })}
              >
                {ctx.t(state.clear ? "nexusKeepToken" : "nexusClearToken")}
              </Button>
              <Button
                id="nexus-save"
                type="submit"
                variant="submit"
                disabled={state.busy || !state.status || !state.dirty}
              >
                {ctx.t("nexusSave")}
              </Button>
              <Button id="nexus-reset" type="button" disabled={state.busy || !state.status} onClick={() => save(true)}>
                {ctx.t("nexusReset")}
              </Button>
              <Button id="nexus-retry" type="button" disabled={state.busy || state.dirty} onClick={refresh}>
                {ctx.t("retry")}
              </Button>
            </div>
            <p id="nexus-status" role="status" aria-live="polite">
              {state.message && ctx.t(state.message)}
            </p>
            <p>{ctx.t("nexusDescription")}</p>
          </div>
        }
      >
        <ui.SettingsRow
          id="sigma-nexus"
          title={<label for="nexus-token">{ctx.t("nexusToken")}</label>}
          description={
            <>
              <span id="nexus-token-hint">{ctx.t("nexusTokenHint")}</span>
              <Show when={state.status}>
                {(status) => (
                  <p id="nexus-token-source">
                    {ctx.t(
                      status().tokenSource === "saved"
                        ? "nexusTokenSaved"
                        : status().tokenSource === "environment"
                          ? "nexusTokenEnvironment"
                          : "nexusTokenMissing",
                    )}
                  </p>
                )}
              </Show>
              <Show when={state.clear}>
                <p>{ctx.t("nexusClearPending")}</p>
              </Show>
            </>
          }
        >
          <div class="sigma-settings-field">
            <TextInput
              id="nexus-token"
              type="password"
              autocomplete="new-password"
              spellcheck={false}
              aria-describedby="nexus-token-hint"
              value={state.token}
              disabled={state.busy || !state.status}
              onInput={(event) =>
                setState({ token: event.currentTarget.value, clear: false, dirty: true, message: "" })
              }
            />
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow
          title={<label for="nexus-home">{ctx.t("nexusHome")}</label>}
          description={<span id="nexus-home-hint">{ctx.t("nexusHomeHint")}</span>}
        >
          <div class="sigma-settings-field">
            <TextInput
              id="nexus-home"
              autocomplete="off"
              spellcheck={false}
              aria-describedby="nexus-home-hint"
              placeholder="~/.rho"
              value={state.home}
              disabled={state.busy || !state.status}
              onInput={(event) => setState({ home: event.currentTarget.value, dirty: true, message: "" })}
            />
          </div>
        </ui.SettingsRow>
        <Show when={state.status}>
          {(status) => (
            <ui.SettingsRow title={ctx.t("nexusEffectiveHome")}>
              <code id="nexus-effective-home" class="sigma-settings-value">
                {status().effectiveHome}
              </code>
            </ui.SettingsRow>
          )}
        </Show>
      </ui.SettingsSection>
    </form>
  )
}
