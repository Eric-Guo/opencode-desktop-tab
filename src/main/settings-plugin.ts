import { app } from "electron"
import { Effect } from "effect"
import type { DesktopExtensionServices } from "@opencode/desktop/extension"
import type { MainContext } from "@opencode/plugin/gui/main"
import { Settings } from "../shared/settings"
import type { SearchProvider } from "../shared/settings"
import { nexusService } from "@opencode/nexus-ui/desktop"
import { pairNative } from "./nexus-native"
import { createNexusSettings } from "./nexus-settings"

export function setup(ctx: MainContext, host: DesktopExtensionServices, changed: () => void) {
  const nexus = createNexusSettings(ctx.storage)
  const search = (signal: AbortSignal, provider?: SearchProvider) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { searchSettings } = yield* Effect.promise(() => import("./settings"))
        const connection = yield* Effect.promise(() => host.connection())

        return yield* searchSettings(connection, app.getPath("home"), provider)
      }),
      { signal },
    )

  const image = (signal: AbortSignal, selection?: string | null) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const { imageSettings } = yield* Effect.promise(() => import("./settings"))
        const connection = yield* Effect.promise(() => host.connection())
        return yield* imageSettings(connection, app.getPath("home"), selection)
      }),
      { signal },
    )

  ctx.provide(Settings, {
    getImage: (_input, caller) => image(caller.signal),
    setImage: (selection, caller) => image(caller.signal, selection),
    get: (_input, caller) => search(caller.signal),
    set: (provider, caller) => search(caller.signal, provider),
    getProxy: () => host.proxy?.get() ?? null,
    setProxy: (settings) => host.proxy?.set(settings) ?? null,
    async nativeStatus() {
      const service = nexusService(await host.connection())
      return service.status().catch(() => null)
    },
    async pairNative(input) {
      const status = await pairNative(ctx.storage, host, input)
      changed()
      return status
    },
    async disconnectNative() {
      const status = await nexusService(await host.connection()).disconnect()
      ctx.storage.remove("nexus-native")
      changed()
      return status
    },
    getNexus: nexus.get,
    setNexus(input) {
      const result = nexus.set(input)

      if (result.ok) changed()

      return result
    },
    resetNexus() {
      const result = nexus.reset()

      if (result.ok) changed()

      return result
    },
    restart: () => host.proxy?.restart(),
  })
}
