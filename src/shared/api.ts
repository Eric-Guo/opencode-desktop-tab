import type { copy } from "./copy"
import type { TabRequest, TabsState } from "./schema"

export type { CybrosCurrentUser, ServerReadyData } from "@opencode/thape/desktop-renderer"
export type { AgentStorageKeys, TabsState } from "./schema"

export type RailAPI = {
  platform: string
  copy: typeof copy
  select(id: string): Promise<void>
  back(): Promise<void>
  forward(): Promise<void>
  reload(): Promise<void>
  action(action: Extract<TabRequest["action"], "settings" | "login" | "help">): Promise<void>
  subscribe(callback: (state: TabsState) => void): () => void
}
