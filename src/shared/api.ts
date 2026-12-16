import type { DesktopPanelPresentation } from "@opencode/desktop/extension"
import type { Credentials, TabRequest, TabsState } from "./schema"

import type { CybrosCurrentUser, ServerReadyData } from "@opencode/thape/desktop-renderer"
export type { CybrosCurrentUser, ServerReadyData }
export type { AgentStorageKeys, TabsState } from "./schema"

export const channels = {
  railRequest: "desktop-tabs-request",
  railState: "desktop-tabs-state",
  account: "desktop-tabs-account",
  siteInitialization: "await-initialization",
  siteCurrentUser: "get-cybros-current-user",
  nexusRefresh: "nexus-browser-refresh",
  nexusLayout: "nexus-browser-layout",
  nexusCommand: "nexus-browser-command",
  nexusState: "nexus-browser-state",
} as const

export type AccountAPI = {
  signIn(credentials: typeof Credentials.Type): Promise<void>
  currentUser(): Promise<CybrosCurrentUser | null>
}

export type ExternalTabAPI = {
  awaitInitialization(): Promise<ServerReadyData>
  getCybrosCurrentUser(): Promise<CybrosCurrentUser>
}

export type RailNavigation = Pick<TabsState, "active" | "navigation">

export type RailMessage =
  | { type: "tabs"; state: TabsState }
  | { type: "navigation"; state: RailNavigation }
  | { type: "presentation"; presentation: DesktopPanelPresentation }

export type RailAPI = {
  platform: string
  select(id: string): Promise<void>
  back(): Promise<void>
  forward(): Promise<void>
  reload(): Promise<void>
  action(action: Extract<TabRequest["action"], "settings" | "login" | "help">): Promise<void>
  subscribe(callback: (message: RailMessage) => void): () => void
}
