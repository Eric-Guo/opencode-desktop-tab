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

export const ProxySettings = Schema.Union([
  Schema.Struct({ mode: Schema.Literals(["default", "direct"]) }),
  Schema.Struct({ mode: Schema.Literal("manual"), url: Schema.String, bypass: Schema.String }),
])

const ProxyStatus = Schema.Struct({ settings: ProxySettings, restartRequired: Schema.Boolean })
const ProxyResult = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: ProxyStatus }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.Literals(["invalid", "storage"]) }),
])

export const Settings = Ipc.define({
  id: "sigmaagents.settings",
  methods: {
    get: { output: SearchSettings },
    set: { input: SearchProvider, output: SearchSettings },
    getProxy: { output: Schema.NullOr(ProxyStatus) },
    setProxy: { input: ProxySettings, output: Schema.NullOr(ProxyResult) },
    restart: {},
  },
})
