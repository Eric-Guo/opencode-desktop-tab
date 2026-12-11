import type { DesktopTab } from "./desktop-tabs"
import { disposeAll } from "./dispose"
import { initialState, selected, transition } from "./tab-machine"
import type { Event } from "./tab-machine"

/** Native handles stay at the edge; the machine owns selection, retention and terminal disposal. */
export function createTabController<View extends { setVisible(visible: boolean): void }>(
  tabs: DesktopTab[],
  host: {
    primary: View
    create(tab: DesktopTab): View
    attach(view: View): void
    release(view: View): void
    changed(tab: DesktopTab): void
  },
) {
  const views = new Map([["opencode", host.primary]])
  const current = { state: initialState() }
  const release = (id: string) => {
    const view = views.get(id)
    views.delete(id)
    if (view) host.release(view)
  }
  const dispatch = (event: Event) => {
    const next = transition(current.state, event, tabs)
    if (event.type === "dispose") {
      current.state = next.state
      return disposeAll(next.commands.map((command) => () => release(command.id)))
    }

    // Commit selection only after the new view is attached.
    next.commands
      .filter((command) => command.type === "create")
      .forEach((command) => {
        const tab = tabs.find((tab) => tab.id === command.id)
        if (!tab) return

        const view = host.create(tab)

        try {
          host.attach(view)
        } catch (error) {
          try {
            host.release(view)
          } catch {
            // Keep the attachment error if the host cannot tear down the view.
          }

          throw error
        }

        views.set(command.id, view)
      })
    current.state = next.state
    try {
      next.commands.forEach((command) => {
        if (command.type === "show") views.forEach((view, id) => view.setVisible(id === command.id))
        if (command.type === "release") release(command.id)
      })
    } finally {
      // Layout, focus and the rail follow the committed selection even if the old view failed to close.
      const change = next.commands.find((command) => command.type === "changed")
      const tab = change && tabs.find((tab) => tab.id === change.id)
      if (tab) host.changed(tab)
    }
  }
  return {
    id: () => selected(current.state),
    active: () => {
      const view = views.get(selected(current.state) ?? "")
      if (!view) throw new Error("Tab controller is disposed")
      return view
    },
    views: () => [...views.values()],
    select: (id: string) => dispatch({ type: "select", id }),
    dispose: () => dispatch({ type: "dispose" }),
  }
}
