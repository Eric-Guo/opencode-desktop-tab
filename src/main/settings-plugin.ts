import { app } from "electron"
import type { HttpClient } from "effect/http"
import { Effect, Semaphore } from "effect"
import type { DesktopExtensionServices } from "@opencode/desktop/extension"
import type { MainContext } from "@opencode/plugin/gui/main"
import { Settings } from "../shared/settings"
import type { SearchProvider } from "../shared/settings"
import { pairNative } from "./nexus-native"
import { electronHttp, serviceClient } from "./service-client"

export function setup(ctx: MainContext, host: DesktopExtensionServices, changed: () => void) {
  const config = Semaphore.makeUnsafe(1)
  const native = Semaphore.makeUnsafe(1)
  const proxy = Semaphore.makeUnsafe(1)
  const endpoint = Effect.fn("DesktopTab.endpoint")(function* () {
    const current = ctx.serverEndpoints.get("sidecar")
    if (current) return current
    const connection = yield* Effect.promise(() => host.connection())
    return {
      url: connection.url,
      headers: Object.fromEntries(
        connection.password
          ? [["authorization", `Basic ${Buffer.from(`opencode:${connection.password}`).toString("base64")}`]]
          : [],
      ),
    }
  })
  const run = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>, signal: AbortSignal, mutation = false) =>
    Effect.runPromise(effect.pipe(electronHttp, Effect.timeout(mutation ? "60 seconds" : "30 seconds")), { signal })
  const search = (provider?: SearchProvider) =>
    Effect.gen(function* () {
      const { searchSettings } = yield* Effect.promise(() => import("./settings"))
      return yield* searchSettings(yield* endpoint(), app.getPath("home"), provider)
    })
  const image = (selection?: string | null) =>
    Effect.gen(function* () {
      const { imageSettings } = yield* Effect.promise(() => import("./settings"))
      return yield* imageSettings(yield* endpoint(), app.getPath("home"), selection)
    })
  const nexus = Effect.gen(function* () {
    const client = yield* serviceClient(yield* endpoint())
    return client.experimental.nexus
  })
  const notify = (section: "search" | "image" | "proxy" | "nexus", origin: number) =>
    Effect.sync(() => {
      ctx.windows
        .list()
        .filter((window) => window.id !== origin)
        .forEach((window) => provider.emit("changed", section, window.id))
      if (section === "nexus") changed()
    })
  const provider = ctx.provide(Settings, {
    get: (_input, caller) => run(search(), caller.signal),
    set: (selection, caller) =>
      run(
        config.withPermit(search(selection).pipe(Effect.tap(() => notify("search", caller.window)))),
        ctx.signal,
        true,
      ),
    getImage: (_input, caller) => run(image(), caller.signal),
    setImage: (selection, caller) =>
      run(config.withPermit(image(selection).pipe(Effect.tap(() => notify("image", caller.window)))), ctx.signal, true),
    getProxy: (_input, caller) =>
      run(
        Effect.promise(() => host.proxy?.get() ?? Promise.resolve(null)),
        caller.signal,
      ),
    setProxy: (settings, caller) =>
      run(
        proxy.withPermit(
          Effect.promise(() => host.proxy?.set(settings) ?? Promise.resolve(null)).pipe(
            Effect.tap((result) => (result?.ok ? notify("proxy", caller.window) : Effect.void)),
          ),
        ),
        ctx.signal,
        true,
      ),
    nativeStatus: (_input, caller) =>
      run(
        Effect.gen(function* () {
          const service = yield* nexus
          return yield* service.status().pipe(Effect.catchTag("InvalidRequestError", () => Effect.succeed(null)))
        }),
        caller.signal,
      ),
    pairNative: (input, caller) =>
      run(
        native.withPermit(
          Effect.gen(function* () {
            const service = yield* nexus
            const status = yield* pairNative(ctx.storage, service, input).pipe(
              Effect.catchTag("NativeFailure", (failure) => Effect.fail(new Error(ctx.t(failure.reason)))),
            )
            yield* notify("nexus", caller.window)
            return status
          }),
        ),
        ctx.signal,
        true,
      ),
    disconnectNative: (_input, caller) =>
      run(
        native.withPermit(
          Effect.gen(function* () {
            const service = yield* nexus
            const status = yield* service.disconnect()
            ctx.storage.remove("nexus-native")
            yield* notify("nexus", caller.window)
            return status
          }),
        ),
        ctx.signal,
        true,
      ),
    restart: () => host.proxy?.restart(),
  })
}
