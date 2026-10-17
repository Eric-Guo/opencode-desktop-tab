import { net } from "electron"
import { join } from "node:path"
import type { WebSearch } from "@opencode/schema/websearch"
import type { SearchSettings } from "../shared/api"

const providers = new Set(["searchkimi", "exa", "tavily", "firecrawl", "parallel", "tinyfish"])

export async function searchSettings(
  connection: { url: string; password: string | null },
  directory: string,
  provider?: string,
): Promise<SearchSettings> {
  if (provider !== undefined && !providers.has(provider)) throw new Error("Invalid search provider")

  const request = async (path: string, update?: string) => {
    const url = new URL(path, connection.url)
    url.searchParams.set("location[directory]", directory)
    if (update !== undefined) url.searchParams.set("target", "user")

    const response = await net.fetch(url.href, {
      method: update === undefined ? "GET" : "PATCH",
      headers: {
        "content-type": "application/json",
        ...(connection.password
          ? { authorization: `Basic ${Buffer.from(`opencode:${connection.password}`).toString("base64")}` }
          : {}),
      },
      ...(update === undefined ? {} : { body: JSON.stringify({ websearch: { provider: update } }) }),
    })
    if (!response.ok) throw new Error("Search settings request failed")
    return response
  }

  if (provider !== undefined) await request("/api/experimental/config", provider)

  const data = await Promise.all([
    request("/api/websearch/provider").then((response) => response.json()),
    request("/api/config").then((response) => response.json()),
  ])
  if (!isRecord(data[0]) || !Array.isArray(data[0].data) || !data[0].data.every(isProvider) || !Array.isArray(data[1]))
    throw new Error("Invalid search settings")

  const documents = data[1].flatMap((entry: unknown) => {
    if (!isRecord(entry)) throw new Error("Invalid search configuration")
    if (entry.type !== "document") return []
    if (!isRecord(entry.info)) throw new Error("Invalid search configuration")
    if (entry.info.websearch === undefined) return []
    if (entry.path !== undefined && typeof entry.path !== "string") throw new Error("Invalid search configuration")

    const selection =
      entry.info.websearch === false
        ? (false as const)
        : isRecord(entry.info.websearch) && typeof entry.info.websearch.provider === "string"
          ? entry.info.websearch.provider
          : undefined
    if (selection === undefined) throw new Error("Invalid search configuration")

    return [{ path: entry.path, selection }]
  })
  const file = join(process.env.XDG_CONFIG_HOME || join(directory, ".config"), "opencode", "opencode.jsonc")
  const effective = documents.at(-1)
  return {
    providers: data[0].data.filter((item) => providers.has(item.id)).map((item) => ({ id: item.id, name: item.name })),
    selection: effective?.selection ?? null,
    saved: documents.findLast((entry) => entry.path === file)?.selection ?? null,
    source: effective ? (effective.path ?? "OPENCODE_CONFIG_CONTENT") : null,
    file,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isProvider(value: unknown): value is WebSearch.Provider {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string"
}
