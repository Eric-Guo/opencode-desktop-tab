import { For, Show, onCleanup } from "solid-js"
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
  const root = document.documentElement
  const variables = new Set<string>()
  const sheets = new Map<string, HTMLLinkElement>()
  document.body.dataset.platform = api.platform
  onCleanup(
    api.subscribe((message) => {
      if (message.type === "tabs") {
        // Reconcile by id so a fresh snapshot preserves the focused tab's DOM node.
        setState(reconcile(message.state))
        return
      }
      if (message.type === "navigation") {
        setState(message.state)
        return
      }

      const presentation = message.presentation
      root.style.colorScheme = presentation.mode
      root.dataset.colorScheme = presentation.mode
      root.dataset.motion = presentation.motion ?? "full"
      root.lang = presentation.locale
      root.dir = presentation.direction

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
      <nav id="page-navigation" aria-label={railCopy.pageNavigation}>
        <button
          id="back"
          class="navigation-button"
          title={railCopy.back}
          aria-label={railCopy.back}
          disabled={!state.navigation.canGoBack}
          onClick={() => void api.back()}
          innerHTML={railIcons.back}
        />
        <button
          id="reload"
          class="navigation-button"
          title={state.navigation.load === "failed" ? railCopy.pageLoadFailed : railCopy.reload}
          aria-label={railCopy.reload}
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
          title={railCopy.forward}
          aria-label={railCopy.forward}
          disabled={!state.navigation.canGoForward}
          onClick={() => void api.forward()}
          innerHTML={railIcons.forward}
        />
      </nav>
      <nav id="tabs" aria-label={railCopy.tabs} data-scrollable>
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
      <nav id="tools" aria-label={railCopy.navigation}>
        <button
          id="login"
          class="tab-button"
          title={railCopy.signIn}
          aria-label={railCopy.signIn}
          hidden={state.ssoConfigured}
          onClick={() => void api.action("login")}
        >
          <span class="tab-icon" aria-hidden="true" innerHTML={railIcons.login} />
          <span class="tab-label">{railCopy.login}</span>
        </button>
        <button
          id="help"
          class="tab-button"
          title={railCopy.help}
          aria-label={railCopy.help}
          onClick={() => void api.action("help")}
        >
          <span class="tab-icon" aria-hidden="true" innerHTML={railIcons.help} />
        </button>
        <button
          id="settings"
          class="tool"
          title={railCopy.settings}
          aria-label={railCopy.settings}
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
