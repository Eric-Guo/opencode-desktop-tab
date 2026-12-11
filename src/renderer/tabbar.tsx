import { For, Show, createMemo, createSignal, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Loader } from "@opencode/ui/loader"
import { render } from "solid-js/web"
import { railCopy } from "../shared/copy"
import type { RailAPI, TabsState } from "../shared/api"
import { tabIcons } from "./tab-icons"
import { railIcons } from "./rail-icons"
import "./tabbar.css"

declare global {
  interface Window {
    desktopTabs: RailAPI
  }
}

function Rail() {
  const api = window.desktopTabs
  const [state, setState] = createStore<TabsState>({
    active: "opencode",
    ssoConfigured: true,
    tabs: [],
    navigation: { canGoBack: false, canGoForward: false },
  })
  const [locale, setLocale] = createSignal("en")
  const copy = createMemo(() => railCopy(locale()))
  const root = document.documentElement
  const variables = new Set<string>()
  const sheets = new Map<string, HTMLLinkElement>()
  document.body.dataset.platform = api.platform
  onCleanup(
    api.subscribe((message) => {
      if (message.type === "tabs") {
        // Reconcile by id so navigation updates preserve the focused tab's DOM node.
        setState(reconcile(message.state))
        return
      }

      const presentation = message.presentation
      root.style.colorScheme = presentation.mode
      root.dataset.colorScheme = presentation.mode
      root.dataset.motion = presentation.motion ?? "full"
      root.lang = presentation.locale
      root.dir = presentation.direction
      setLocale(presentation.locale)

      variables.forEach((key) => {
        if (Object.hasOwn(presentation.variables, key)) return
        root.style.removeProperty(key)
        variables.delete(key)
      })
      Object.entries(presentation.variables).forEach(([key, value]) => {
        root.style.setProperty(key, value)
        variables.add(key)
      })
      presentation.stylesheets.forEach((href) => {
        if (sheets.has(href)) return
        const link = document.createElement("link")
        link.rel = "stylesheet"
        link.href = href
        document.head.prepend(link)
        sheets.set(href, link)
      })
      sheets.forEach((link, href) => {
        if (presentation.stylesheets.includes(href)) return
        link.remove()
        sheets.delete(href)
      })
    }),
  )
  onCleanup(() => {
    variables.forEach((key) => root.style.removeProperty(key))
    sheets.forEach((link) => link.remove())
  })

  return (
    <main class="agent-rail">
      <nav id="page-navigation" aria-label={copy().pageNavigation}>
        <button
          id="back"
          class="navigation-button"
          title={copy().back}
          aria-label={copy().back}
          disabled={!state.navigation.canGoBack}
          onClick={() => void api.back()}
          innerHTML={railIcons.back}
        />
        <button
          id="reload"
          class="navigation-button"
          title={state.navigation.load === "failed" ? copy().pageLoadFailed : copy().reload}
          aria-label={copy().reload}
          aria-busy={state.navigation.load === "loading"}
          onClick={() => void api.reload()}
        >
          <Show when={state.navigation.load === "loading"} fallback={<span innerHTML={railIcons.reload} />}>
            <Loader />
          </Show>
        </button>
        <button
          id="forward"
          class="navigation-button"
          title={copy().forward}
          aria-label={copy().forward}
          disabled={!state.navigation.canGoForward}
          onClick={() => void api.forward()}
          innerHTML={railIcons.forward}
        />
      </nav>
      <nav id="tabs" aria-label={copy().tabs} data-scrollable>
        <For each={state.tabs.filter((tab) => !tab.skipDisplay)}>
          {(tab) => (
            <button
              type="button"
              class="tab-button"
              title={tab.title}
              aria-label={tab.title}
              aria-current={tab.id === state.active ? "page" : undefined}
              data-active={tab.id === state.active}
              onClick={() => void api.select(tab.id)}
            >
              <span class={`tab-icon tab-icon-${tab.id}`} aria-hidden="true">
                <Show when={tabIcons.get(tab.id)} fallback={tab.label.slice(0, 1)}>
                  {(icon) => <span innerHTML={icon()} />}
                </Show>
              </span>
              <span class="tab-label">{tab.label}</span>
            </button>
          )}
        </For>
      </nav>
      <nav id="tools" aria-label={copy().navigation}>
        <button
          id="login"
          class="tab-button"
          title={copy().signIn}
          aria-label={copy().signIn}
          hidden={state.ssoConfigured}
          onClick={() => void api.action("login")}
        >
          <span class="tab-icon" aria-hidden="true" innerHTML={railIcons.login} />
          <span class="tab-label">{copy().login}</span>
        </button>
        <button
          id="help"
          class="tab-button"
          title={copy().help}
          aria-label={copy().help}
          onClick={() => void api.action("help")}
        >
          <span class="tab-icon" aria-hidden="true" innerHTML={railIcons.help} />
        </button>
        <button
          id="settings"
          class="tool"
          title={copy().settings}
          aria-label={copy().settings}
          onClick={() => void api.action("settings")}
        >
          <span class="tab-icon" aria-hidden="true" innerHTML={railIcons.settings} />
        </button>
      </nav>
    </main>
  )
}

const root = document.getElementById("root")
if (root) render(() => <Rail />, root)
