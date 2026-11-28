import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse, type ParseError } from "jsonc-parser"
import { Option, Schema } from "effect"
import { AgentStorageKeys } from "../shared/schema"

const Initialization = Schema.Struct({
  localAgent: Schema.optional(Schema.NonEmptyString),
  welcomeText: Schema.optional(Schema.NonEmptyString),
  suggestedQuestions: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  storageKeys: Schema.optional(AgentStorageKeys),
})
const Tab = Schema.Struct({
  ...Initialization.fields,
  id: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  type: Schema.optional(Schema.Literals(["primary", "web", "local"])),
  skipDisplay: Schema.optional(Schema.Boolean),
  releaseWhenLostFocus: Schema.optional(Schema.Boolean),
  systemControlColor: Schema.optional(Schema.NonEmptyString),
  localServer: Schema.optional(Schema.Boolean),
  localNexus: Schema.optional(Schema.Boolean),
  url: Schema.optional(Schema.NonEmptyString),
  partition: Schema.optional(Schema.NonEmptyString),
  html: Schema.optional(Schema.NonEmptyString),
  devHtml: Schema.optional(Schema.NonEmptyString),
  devServerEnv: Schema.optional(Schema.NonEmptyString),
})
const Config = Schema.Struct({ desktopTabs: Schema.Array(Schema.Unknown) })

export type DesktopTabInitialization = typeof Initialization.Type
export type DesktopTab = ReturnType<typeof parseDesktopTab>
export type RendererDesktopTab = Extract<DesktopTab, { type: "local" }>
export type ExternalDesktopTab = Extract<DesktopTab, { type: "web" }>

export function loadDesktopTabs(configDir = process.env.OPENCODE_CONFIG_DIR?.trim()) {
  if (!configDir) throw new Error("OPENCODE_CONFIG_DIR is required to load desktop tabs")

  const source = join(configDir, "sigmaagents.jsonc")
  return parseDesktopTabs(readFileSync(source, "utf8"), source)
}

export function parseDesktopTabs(text: string, source = "sigmaagents.jsonc") {
  const errors: ParseError[] = []
  const config = Schema.decodeUnknownOption(Config)(parse(text, errors, { allowTrailingComma: true }))
  if (errors.length) throw new Error(`Invalid desktop tab config: ${source}`)
  if (Option.isNone(config)) {
    throw new Error(`Desktop tab config must contain a desktopTabs array: ${source}`)
  }

  const tabs = config.value.desktopTabs.map((tab, index) => parseDesktopTab(tab, index, source))
  if (!tabs.some((tab) => tab.id === "opencode")) {
    throw new Error(`Desktop tab config must contain the opencode tab: ${source}`)
  }
  if (new Set(tabs.map((tab) => tab.id)).size !== tabs.length) {
    throw new Error(`Desktop tab config contains duplicate IDs: ${source}`)
  }
  return tabs
}

function parseDesktopTab(input: unknown, index: number, source: string) {
  const decoded = Schema.decodeUnknownOption(Tab)(input)

  if (Option.isNone(decoded)) throw invalidTab(index, source)

  const value = decoded.value
  const base = {
    id: value.id,
    title: value.title,
    label: value.label,
    skipDisplay: value.skipDisplay ?? false,
    ...(value.localAgent === undefined ? {} : { localAgent: value.localAgent }),
    ...(value.welcomeText === undefined ? {} : { welcomeText: value.welcomeText }),
    ...(value.suggestedQuestions === undefined ? {} : { suggestedQuestions: value.suggestedQuestions }),
    ...(value.storageKeys === undefined ? {} : { storageKeys: value.storageKeys }),
    ...(value.releaseWhenLostFocus === undefined ? {} : { releaseWhenLostFocus: value.releaseWhenLostFocus }),
    ...(value.systemControlColor === undefined ? {} : { systemControlColor: value.systemControlColor }),
  }
  const type = value.type ?? (value.id === "opencode" ? "primary" : value.url !== undefined ? "web" : "local")
  if (type === "primary") {
    if (
      value.id !== "opencode" ||
      value.url !== undefined ||
      value.partition !== undefined ||
      value.html !== undefined ||
      value.devHtml !== undefined ||
      value.devServerEnv !== undefined ||
      value.localServer !== undefined ||
      value.localNexus !== undefined
    )
      throw invalidTab(index, source)
    return { ...base, type: "primary" as const, id: "opencode" as const }
  }
  if (value.id === "opencode") throw invalidTab(index, source)
  if (type === "web") {
    if (
      value.url === undefined ||
      !URL.canParse(value.url) ||
      value.partition === undefined ||
      value.html !== undefined ||
      value.devHtml !== undefined ||
      value.devServerEnv !== undefined ||
      value.localNexus !== undefined
    )
      throw invalidTab(index, source)
    return {
      ...base,
      type: "web" as const,
      url: value.url,
      partition: value.partition,
      ...(value.localServer === undefined ? {} : { localServer: value.localServer }),
    }
  }
  if (type === "local") {
    if (
      value.html === undefined ||
      value.url !== undefined ||
      value.partition !== undefined ||
      value.localServer !== undefined
    )
      throw invalidTab(index, source)
    return {
      ...base,
      type: "local" as const,
      html: value.html,
      ...(value.devHtml === undefined ? {} : { devHtml: value.devHtml }),
      ...(value.devServerEnv === undefined ? {} : { devServerEnv: value.devServerEnv }),
      ...(value.localNexus === undefined ? {} : { localNexus: value.localNexus }),
    }
  }
  throw invalidTab(index, source)
}

function invalidTab(index: number, source: string) {
  return new Error(`Invalid desktop tab at desktopTabs[${index}]: ${source}`)
}
