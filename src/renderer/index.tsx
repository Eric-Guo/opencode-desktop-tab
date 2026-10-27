import type { DesktopRendererExtension } from "@opencode/desktop/extension"
import { settingsMessages } from "../shared/copy"
import type { CybrosCurrentUser, SettingsApi } from "../shared/api"

declare global {
  interface Window {
    sigmaSettings: SettingsApi
    desktopTabAccount: {
      signIn(credentials: { username: string; password: string }): Promise<void>
      currentUser(): Promise<CybrosCurrentUser | null>
    }
  }
}
const extension: DesktopRendererExtension = {
  plugins: [{ id: "sigmaagents", i18n: settingsMessages, windowEntry: () => import("./settings-plugin") }],
  setup(host) {
    return {
      command(id) {
        if (id !== "sso.login") return false
        host.showLogin((credentials) => window.desktopTabAccount.signIn(credentials))
        return true
      },
    }
  },
}
export default extension
