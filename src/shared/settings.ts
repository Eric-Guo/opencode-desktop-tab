import { Schema } from "effect"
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
const NativeStatus = Schema.Struct({
  state: Schema.String,
  origin: Schema.String,
  model: Schema.String,
  workspace: Schema.String,
  directory: Schema.String,
  pairing: Schema.optional(Schema.Struct({ code: Schema.String, url: Schema.String })),
  error: Schema.optional(Schema.String),
})
export type NativeStatus = typeof NativeStatus.Type

export const NexusUpdate = Schema.Struct({
  home: Schema.String,
  token: Schema.optional(Schema.NullOr(Schema.String)),
})
export type NexusUpdate = typeof NexusUpdate.Type

const NexusStatus = Schema.Struct({
  home: Schema.String,
  effectiveHome: Schema.String,
  savedToken: Schema.Boolean,
  tokenSource: Schema.Literals(["saved", "environment", "missing"]),
})
export type NexusStatus = typeof NexusStatus.Type

const NexusResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: NexusStatus }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literals(["home", "encryption", "storage"]) }),
])
export type NexusResult = typeof NexusResult.Type

export const Settings = Ipc.define({
  id: "sigmaagents.settings",
  methods: {
    get: { output: SearchSettings },
    set: { input: SearchProvider, output: SearchSettings },
    getImage: { output: ImageSettings },
    setImage: { input: ImageSelection, output: ImageSettings },
    getProxy: { output: Schema.NullOr(ProxyStatus) },
    setProxy: { input: ProxySettings, output: Schema.NullOr(ProxyResult) },
    nativeStatus: { output: Schema.NullOr(NativeStatus) },
    pairNative: { input: NativeSetup, output: NativeStatus },
    disconnectNative: { output: NativeStatus },
    getNexus: { output: NexusStatus },
    setNexus: { input: NexusUpdate, output: NexusResult },
    resetNexus: { output: NexusResult },
    restart: {},
  },
})
