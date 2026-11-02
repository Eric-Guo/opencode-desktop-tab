import { app } from "electron"
import { Effect } from "effect"
import type { DesktopExtensionServices } from "@opencode/desktop/extension"
import type { MainContext } from "@opencode/plugin/gui/main"
import { Settings } from "../shared/settings"
import type { SearchProvider } from "../shared/settings"

export function setup(ctx: MainContext, host: DesktopExtensionServices) {
  const search = (signal: AbortSignal, provider?: SearchProvider) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { searchSettings } = yield* Effect.promise(() => import("./settings"))
        const connection = yield* Effect.promise(() => host.connection())

        return yield* searchSettings(connection, app.getPath("home"), provider)
      }),
      { signal },
    )

  ctx.provide(Settings, {
    get: (_input, caller) => search(caller.signal),
    set: (provider, caller) => search(caller.signal, provider),
    getProxy: () => host.proxy?.get() ?? null,
    setProxy: (settings) => host.proxy?.set(settings) ?? null,
    restart: () => host.proxy?.restart(),
  })
}
