import type { DesktopProxySettings, DesktopProxyStatus, DesktopProxyResult } from "@opencode/desktop/extension"
import type { WebSearch } from "@opencode/schema/websearch"

export type CybrosCurrentUser = { chinese_name: string; clerk_code: string }
export type AgentStorageKeys = {
  sessionID: string
  sessionDirectory: string
  promptDraft: string
}
export type ServerReadyData = {
  url: string
  password?: string | null
  ssoJwtSecretKey?: string
  localAgent?: string
  welcomeText?: string
  suggestedQuestions?: string[]
  storageKeys?: AgentStorageKeys
}
export type TabsState = {
  active: string
  ssoConfigured: boolean
  tabs: { id: string; title: string; label: string; skipDisplay: boolean }[]
  navigation: { canGoBack: boolean; canGoForward: boolean }
}

export type SearchSettings = {
  providers: WebSearch.Provider[]
  selection: string | false | null
  saved: string | false | null
  source: string | null
  file: string
}

export type SettingsApi = {
  get(): Promise<SearchSettings>
  set(provider: string): Promise<SearchSettings>
  getProxy(): Promise<DesktopProxyStatus | null>
  setProxy(settings: DesktopProxySettings): Promise<DesktopProxyResult | null>
  restart(): Promise<void>
}
