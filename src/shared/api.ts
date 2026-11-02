import type { AgentStorageKeys } from "./schema"
export type { AgentStorageKeys, TabsState } from "./schema"

export type CybrosCurrentUser = { chinese_name: string; clerk_code: string }
export type ServerReadyData = {
  url: string
  password?: string | null
  ssoJwtSecretKey?: string
  localAgent?: string
  welcomeText?: string
  suggestedQuestions?: readonly string[]
  storageKeys?: AgentStorageKeys
}
