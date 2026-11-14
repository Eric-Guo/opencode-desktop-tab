import { join } from "node:path"
import { Effect, Option, Schema } from "effect"
import { ConfigModel } from "@opencode/schema/config/model"
import { ConfigWebSearch } from "@opencode/schema/config/websearch"
import { WebSearch } from "@opencode/client/effect"
import { serviceClient } from "./service-client"
import { SearchProvider } from "../shared/settings"

export const searchSettings = Effect.fn("DesktopTab.searchSettings")(function* (
  endpoint: { url: string; headers: Readonly<Record<string, string>> },
  directory: string,
  provider?: SearchProvider,
) {
  const client = yield* serviceClient(endpoint)
  const location = { directory }

  if (provider !== undefined)
    yield* client.experimental.config.update({
      location,
      target: "user",
      websearch: new ConfigWebSearch.Info({ provider: Schema.decodeSync(WebSearch.ID)(provider) }),
    })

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
  const file = join(process.env.XDG_CONFIG_HOME || join(directory, ".config"), "opencode", "opencode.jsonc")
  const effective = documents.at(-1)

  return {
    providers: data[0].data.flatMap((item) => {
      const id = Schema.decodeUnknownOption(SearchProvider)(item.id)

      return Option.isSome(id) ? [{ id: id.value, name: item.name }] : []
    }),
    selection: effective?.selection ?? null,
    saved: documents.findLast((entry) => entry.path === file)?.selection ?? null,
    source: effective ? (effective.path ?? "OPENCODE_CONFIG_CONTENT") : null,
    file,
  }
})

export const imageSettings = Effect.fn("DesktopTab.imageSettings")(function* (
  endpoint: { url: string; headers: Readonly<Record<string, string>> },
  directory: string,
  selection?: string | null,
) {
  const client = yield* serviceClient(endpoint)
  const location = { directory }
  if (selection !== undefined)
    yield* client.experimental.config.update({
      location,
      target: "user",
      experimental: {
        image_generate: selection === null ? null : { model: Schema.decodeSync(ConfigModel.Selection)(selection) },
      },
    })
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
  const file = join(process.env.XDG_CONFIG_HOME || join(directory, ".config"), "opencode", "opencode.jsonc")
  const effective = documents.at(-1)
  return {
    models: data[0].data.flatMap((model) => [
      { id: `${model.providerID}/${model.id}`, name: `${model.name} (${model.providerID}/${model.id})` },
      ...model.variants.map((variant) => ({
        id: `${model.providerID}/${model.id}#${variant.id}`,
        name: `${model.name} — ${variant.id} (${model.providerID})`,
      })),
    ]),
    selection: effective?.selection ?? null,
    saved: documents.findLast((entry) => entry.path === file)?.selection ?? null,
    source: effective ? (effective.path ?? "OPENCODE_CONFIG_CONTENT") : null,
    file,
  }
})
