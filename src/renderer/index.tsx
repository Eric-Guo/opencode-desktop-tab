import type { DesktopRendererExtension } from "@opencode/desktop/extension"
import definition from "../shared/plugin"
import type { CybrosCurrentUser } from "../shared/api"

declare global {
  interface Window {
    desktopTabAccount: {
      signIn(credentials: { username: string; password: string }): Promise<void>
      currentUser(): Promise<CybrosCurrentUser | null>
    }
  }
}
const extension: DesktopRendererExtension = {
  plugins: [{ ...definition, id: "sigmaagents", windowEntry: () => import("./settings-plugin") }],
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
