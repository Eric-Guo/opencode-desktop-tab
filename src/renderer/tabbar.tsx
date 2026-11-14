import { For, Show, createMemo, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Loader } from "@opencode/ui/loader"
import { render } from "solid-js/web"
import { railCopy } from "../shared/copy"
import type { TabsState } from "../shared/schema"
import { tabIcons } from "./tab-icons"
import { railIcons } from "./rail-icons"
import "./tabbar.css"

declare global {
  interface Window {
    desktopTabs: {
      platform: string
      select(id: string): Promise<void>
      back(): Promise<void>
      forward(): Promise<void>
      reload(): Promise<void>
      action(action: string): Promise<void>
      subscribe(callback: (state: TabsState) => void): () => void
    }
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
  const copy = createMemo(() => railCopy(state.presentation?.locale ?? "en"))
  const sheets = new Map<string, HTMLLinkElement>()
  document.body.dataset.platform = api.platform
  onCleanup(
    api.subscribe((next) => {
      const presentation = next.presentation
      if (presentation) {
        const root = document.documentElement
        root.style.colorScheme = presentation.mode
        root.dataset.colorScheme = presentation.mode
        root.dataset.motion = presentation.motion ?? "full"
        root.lang = presentation.locale
        root.dir = presentation.direction
        Object.entries(presentation.variables).forEach(([key, value]) => root.style.setProperty(key, value))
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
      }
      // Reconcile by id: navigation updates preserve the focused tab's DOM node.
      setState(reconcile(next))
    }),
  )
  onCleanup(() => sheets.forEach((link) => link.remove()))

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
