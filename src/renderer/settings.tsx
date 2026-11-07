import { For, Show, createMemo, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { createLatest, usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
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
  const api = ctx.main(Settings)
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
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <h2 class="settings-tab-title">{ctx.t("sigmaSettings")}</h2>
        </div>
      </div>
      <div class="settings-tab-body settings-tab-body--sectioned sigma-settings">
        <section class="settings-section" data-action="sigma-search" aria-labelledby="search-title">
          <h3 id="search-title" class="settings-section-title">
            {ctx.t("searchTitle")}
          </h3>
          <p id="search-description">{ctx.t("searchDescription")}</p>
          <div class="sigma-settings-controls">
            <select
              id="provider"
              aria-labelledby="search-title"
              aria-describedby="search-description"
              disabled={state.busy || !state.available}
              value={state.selected}
              onChange={(event) => setState("selected", event.currentTarget.value)}
            >
              <For each={state.search?.providers}>
                {(provider) => (
                  <option value={provider.id} selected={provider.id === state.selected}>
                    {provider.name}
                  </option>
                )}
              </For>
            </select>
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
          <dl>
            <dt>{ctx.t("searchEffective")}</dt>
            <dd id="effective">{state.search?.selection || "—"}</dd>
            <dt>{ctx.t("searchFile")}</dt>
            <dd id="file">{state.search?.file}</dd>
            <dt>{ctx.t("searchSource")}</dt>
            <dd id="source">{state.search?.source ?? "—"}</dd>
          </dl>
          <p id="search-credentials">{ctx.t("searchCredentialNote")}</p>
        </section>
        <section class="settings-section" data-action="sigma-proxy" aria-labelledby="proxy-title">
          <h3 id="proxy-title" class="settings-section-title">
            {ctx.t("proxyTitle")}
          </h3>
          <p>{ctx.t("proxyDescription")}</p>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              loadProxy(true)
            }}
          >
            <div class="sigma-settings-field">
              <label for="proxy-mode">{ctx.t("proxyMode")}</label>
              <select
                id="proxy-mode"
                disabled={state.proxy.busy || !state.proxy.available}
                value={state.proxy.mode}
                onInput={(event) =>
                  setState("proxy", {
                    mode: event.currentTarget.value as DesktopProxySettings["mode"],
                    dirty: true,
                    message: "",
                  })
                }
              >
                <option value="default">{ctx.t("proxyDefault")}</option>
                <option value="manual">{ctx.t("proxyManual")}</option>
                <option value="direct">{ctx.t("proxyDirect")}</option>
              </select>
            </div>
            <div class="sigma-settings-field">
              <label for="proxy-url">{ctx.t("proxyUrl")}</label>
              <input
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
              <p id="proxy-url-hint">{ctx.t("proxyUrlHint")}</p>
            </div>
            <div class="sigma-settings-field">
              <label for="proxy-bypass">{ctx.t("proxyBypass")}</label>
              <input
                id="proxy-bypass"
                autocomplete="off"
                spellcheck={false}
                aria-describedby="proxy-bypass-hint"
                placeholder={ctx.t("proxyBypassPlaceholder")}
                value={state.proxy.bypass}
                disabled={state.proxy.busy || !state.proxy.available || state.proxy.mode !== "manual"}
                onInput={(event) => setState("proxy", { bypass: event.currentTarget.value, dirty: true, message: "" })}
              />
              <p id="proxy-bypass-hint">{ctx.t("proxyBypassHint")}</p>
            </div>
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
          </form>
          <p id="proxy-status" role="status" aria-live="polite">
            {state.proxy.message && ctx.t(state.proxy.message)}
          </p>
          <p>{ctx.t("proxyRestartNote")}</p>
        </section>
        <NexusSettingsForm />
      </div>
    </>
  )
}

function NexusSettingsForm() {
  const ctx = usePlugin<typeof definition>()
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
    <section class="settings-section" data-action="sigma-nexus" aria-labelledby="nexus-title">
      <h3 id="nexus-title" class="settings-section-title">
        {ctx.t("nexusTitle")}
      </h3>
      <p>{ctx.t("nexusDescription")}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <div class="sigma-settings-field">
          <label for="nexus-token">{ctx.t("nexusToken")}</label>
          <input
            id="nexus-token"
            type="password"
            autocomplete="new-password"
            spellcheck={false}
            aria-describedby="nexus-token-hint"
            value={state.token}
            disabled={state.busy || !state.status}
            onInput={(event) => setState({ token: event.currentTarget.value, clear: false, dirty: true, message: "" })}
          />
          <p id="nexus-token-hint">{ctx.t("nexusTokenHint")}</p>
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
          <Button
            id="nexus-clear-token"
            type="button"
            disabled={state.busy || !state.status?.savedToken}
            onClick={() => setState({ clear: !state.clear, token: "", dirty: true, message: "" })}
          >
            {ctx.t(state.clear ? "nexusKeepToken" : "nexusClearToken")}
          </Button>
        </div>
        <div class="sigma-settings-field">
          <label for="nexus-home">{ctx.t("nexusHome")}</label>
          <input
            id="nexus-home"
            autocomplete="off"
            spellcheck={false}
            aria-describedby="nexus-home-hint"
            placeholder="~/.rho"
            value={state.home}
            disabled={state.busy || !state.status}
            onInput={(event) => setState({ home: event.currentTarget.value, dirty: true, message: "" })}
          />
          <p id="nexus-home-hint">{ctx.t("nexusHomeHint")}</p>
        </div>
        <Show when={state.status}>
          {(status) => (
            <dl>
              <dt>{ctx.t("nexusEffectiveHome")}</dt>
              <dd id="nexus-effective-home">{status().effectiveHome}</dd>
            </dl>
          )}
        </Show>
        <div class="sigma-settings-controls">
          <Button id="nexus-save" type="submit" variant="submit" disabled={state.busy || !state.status || !state.dirty}>
            {ctx.t("nexusSave")}
          </Button>
          <Button id="nexus-reset" type="button" disabled={state.busy || !state.status} onClick={() => save(true)}>
            {ctx.t("nexusReset")}
          </Button>
          <Button id="nexus-retry" type="button" disabled={state.busy || state.dirty} onClick={refresh}>
            {ctx.t("retry")}
          </Button>
        </div>
      </form>
      <p id="nexus-status" role="status" aria-live="polite">
        {state.message && ctx.t(state.message)}
      </p>
    </section>
  )
}
