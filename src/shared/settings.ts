import { Schema } from "effect"
import { ConfigWebFetch } from "@opencode/schema/config/webfetch"
import { Ipc } from "@opencode/plugin/gui"

export const SearchProvider = Schema.Literals(["searchkimi", "exa", "tavily", "firecrawl", "parallel", "tinyfish"])
export type SearchProvider = typeof SearchProvider.Type

const Selection = Schema.Union([Schema.String, Schema.Literal(false), Schema.Null])

export const SearchSettings = Schema.Struct({
  providers: Schema.Array(Schema.Struct({ id: SearchProvider, name: Schema.String })),
  selection: Selection,
  saved: Selection,
  source: Schema.NullOr(Schema.String),
  file: Schema.String,
})
export type SearchSettings = typeof SearchSettings.Type

export const FetchSettings = Schema.Struct({
  selection: ConfigWebFetch.Provider,
  saved: Schema.NullOr(ConfigWebFetch.Provider),
  source: Schema.NullOr(Schema.String),
  file: Schema.String,
})
export type FetchSettings = typeof FetchSettings.Type

export const ImageSettings = Schema.Struct({
  models: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  selection: Selection,
  saved: Selection,
  source: Schema.NullOr(Schema.String),
  file: Schema.String,
})
export type ImageSettings = typeof ImageSettings.Type

export const ImageSelection = Schema.NullOr(Schema.String.check(Schema.isPattern(/^[^/#]+\/[^#]+(?:#[^#]+)?$/u)))

export const ProxySettings = Schema.Union([
  Schema.Struct({ mode: Schema.Literals(["default", "direct"]) }),
  Schema.Struct({ mode: Schema.Literal("manual"), url: Schema.String, bypass: Schema.String }),
])

const ProxyStatus = Schema.Struct({ settings: ProxySettings, restartRequired: Schema.Boolean })
const ProxyResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: ProxyStatus }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literals(["invalid", "storage"]) }),
])

export const NativeSetup = Schema.Struct({
  origin: Schema.String,
  model: Schema.String,
  workspace: Schema.String,
  directory: Schema.String,
  token: Schema.String,
})

export class NativeFailure extends Schema.TaggedError<NativeFailure>()("NativeFailure", {
  reason: Schema.Literals(["nativeTokenRequired", "nativeStorageUnavailable", "nativeOriginChanged"]),
}) {}

const NativeStatus = Schema.Struct({
  state: Schema.Literals(["unpaired", "pairing", "connecting", "ready", "error"]),
  origin: Schema.String,
  model: Schema.String,
  workspace: Schema.String,
  directory: Schema.String,
  pairing: Schema.optional(Schema.Struct({ code: Schema.String, url: Schema.String })),
  error: Schema.optional(Schema.String),
})
export type NativeStatus = typeof NativeStatus.Type

export const Settings = Ipc.define({
  id: "sigmaagents.settings",
  events: { changed: Schema.Literals(["search", "fetch", "image", "proxy", "nexus"]) },
  methods: {
    get: { output: SearchSettings },
    set: { input: SearchProvider, output: SearchSettings },
    getFetch: { output: FetchSettings },
    setFetch: { input: ConfigWebFetch.Provider, output: FetchSettings },
    getImage: { output: ImageSettings },
    setImage: { input: ImageSelection, output: ImageSettings },
    getProxy: { output: Schema.NullOr(ProxyStatus) },
    setProxy: { input: ProxySettings, output: Schema.NullOr(ProxyResult) },
    nativeStatus: { output: Schema.NullOr(NativeStatus) },
    pairNative: { input: NativeSetup, output: Schema.Union([NativeStatus, NativeFailure]) },
    disconnectNative: { output: NativeStatus },
    restart: {},
  },
})
