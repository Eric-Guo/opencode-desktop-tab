import { join } from "node:path"
import { Effect, Option, Schema } from "effect"
import { ConfigModel } from "@opencode/schema/config/model"
import { ConfigWebFetch } from "@opencode/schema/config/webfetch"
import { ConfigWebSearch } from "@opencode/schema/config/websearch"
import { WebSearch } from "@opencode/client/effect"
import { serviceClient } from "./service-client"
import { SearchProvider } from "../shared/settings"

export type ConfigWrite<T> = { selection: T; onAccepted: Effect.Effect<void> }

export const searchSettings = Effect.fn("DesktopTab.searchSettings")(function* (
  endpoint: { url: string; headers: Readonly<Record<string, string>> },
  directory: string,
  write?: ConfigWrite<SearchProvider>,
) {
  const client = yield* serviceClient(endpoint)
  const location = { directory }

  if (write)
    yield* client.experimental.config
      .update({
        location,
        target: "user",
        websearch: new ConfigWebSearch.Info({ provider: Schema.decodeSync(WebSearch.ID)(write.selection) }),
      })
      .pipe(Effect.tap(write.onAccepted))

  const data = yield* Effect.all([client.websearch.providers({ location }), client.config.get({ location })], {
    concurrency: 2,
  })
  const documents = data[1].flatMap((entry) => {
    if (entry.type !== "document" || entry.info.websearch === undefined) return []

    return [
      {
        path: entry.path,
        selection: entry.info.websearch === false ? (false as const) : entry.info.websearch.provider,
      },
    ]
  })

  return {
    providers: data[0].data.flatMap((item) => {
      const id = Schema.decodeUnknownOption(SearchProvider)(item.id)

      return Option.isSome(id) ? [{ id: id.value, name: item.name }] : []
    }),
    ...settingsLocation(directory, documents),
  }
})

export const fetchSettings = Effect.fn("DesktopTab.fetchSettings")(function* (
  endpoint: { url: string; headers: Readonly<Record<string, string>> },
  directory: string,
  write?: ConfigWrite<ConfigWebFetch.Provider>,
) {
  const client = yield* serviceClient(endpoint)
  const location = { directory }

  if (write)
    yield* client.experimental.config
      .update({
        location,
        target: "user",
        experimental: { webfetch: new ConfigWebFetch.Info({ provider: write.selection }) },
      })
      .pipe(Effect.tap(write.onAccepted))

  const entries = yield* client.config.get({ location })
  const settings = settingsLocation(
    directory,
    entries.flatMap((entry) =>
      entry.type === "document" && entry.info.experimental?.webfetch
        ? [{ path: entry.path, selection: entry.info.experimental.webfetch.provider }]
        : [],
    ),
  )

  if (write && settings.saved !== write.selection)
    return yield* Effect.fail(new Error("The OpenCode service did not save the web fetch provider"))

  return { ...settings, selection: settings.selection ?? "direct" }
})

export const imageSettings = Effect.fn("DesktopTab.imageSettings")(function* (
  endpoint: { url: string; headers: Readonly<Record<string, string>> },
  directory: string,
  write?: ConfigWrite<string | null>,
) {
  const client = yield* serviceClient(endpoint)
  const location = { directory }
  if (write)
    yield* client.experimental.config
      .update({
        location,
        target: "user",
        experimental: {
          image_generate:
            write.selection === null ? null : { model: Schema.decodeSync(ConfigModel.Selection)(write.selection) },
        },
      })
      .pipe(Effect.tap(write.onAccepted))

  const data = yield* Effect.all([client.model.list({ location, types: ["image"] }), client.config.get({ location })], {
    concurrency: 2,
  })
  const documents = data[1].flatMap((entry) => {
    if (entry.type !== "document" || entry.info.experimental?.image_generate === undefined) return []
    const value = entry.info.experimental.image_generate
    const model = typeof value === "object" ? value.model : undefined
    return [
      {
        path: entry.path,
        selection:
          value === false
            ? (false as const)
            : model
              ? `${model.providerID}/${model.model}${model.variant ? `#${model.variant}` : ""}`
              : null,
      },
    ]
  })
  return {
    models: data[0].data.flatMap((model) => [
      { id: `${model.providerID}/${model.id}`, name: `${model.name} (${model.providerID}/${model.id})` },
      ...model.variants.map((variant) => ({
        id: `${model.providerID}/${model.id}#${variant.id}`,
        name: `${model.name} — ${variant.id} (${model.providerID})`,
      })),
    ]),
    ...settingsLocation(directory, documents),
  }
})

function settingsLocation<T extends string | false | null>(
  directory: string,
  documents: readonly { path?: string; selection: T }[],
) {
  const file = join(process.env.XDG_CONFIG_HOME || join(directory, ".config"), "opencode", "opencode.jsonc")
  const effective = documents.at(-1)

  return {
    selection: effective?.selection ?? null,
    saved: documents.findLast((entry) => entry.path === file)?.selection ?? null,
    source: effective ? (effective.path ?? "OPENCODE_CONFIG_CONTENT") : null,
    file,
  }
}
