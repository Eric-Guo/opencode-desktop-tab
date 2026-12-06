import { Schema } from "effect"

export const AgentStorageKeys = Schema.Struct({
  sessionID: Schema.NonEmptyString,
  sessionDirectory: Schema.NonEmptyString,
  promptDraft: Schema.NonEmptyString,
})
export type AgentStorageKeys = typeof AgentStorageKeys.Type

export const TabsState = Schema.Struct({
  presentation: Schema.optional(
    Schema.Struct({
      mode: Schema.Literals(["light", "dark"]),
      locale: Schema.String,
      motion: Schema.optional(Schema.Literals(["reduce", "full"])),
      direction: Schema.Literals(["ltr", "rtl"]),
      variables: Schema.Record(Schema.String, Schema.String),
      stylesheets: Schema.Array(Schema.String),
    }),
  ),
  active: Schema.String,
  ssoConfigured: Schema.Boolean,
  tabs: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.String, label: Schema.String, skipDisplay: Schema.Boolean }),
  ),
  navigation: Schema.Struct({
    load: Schema.optional(Schema.Literals(["loading", "ready", "failed"])),
    canGoBack: Schema.Boolean,
    canGoForward: Schema.Boolean,
  }),
})
export type TabsState = typeof TabsState.Type

export const TabRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literal("select"), value: Schema.String }),
  Schema.Struct({ action: Schema.Literals(["subscribe", "back", "forward", "reload", "settings", "login", "help"]) }),
])
export type TabRequest = typeof TabRequest.Type

export const Credentials = Schema.Struct({ username: Schema.String, password: Schema.String })

export const AccountRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literal("current-user") }),
  Schema.Struct({ action: Schema.Literal("sign-in"), credentials: Credentials }),
])
