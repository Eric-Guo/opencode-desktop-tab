import type { IpcMainInvokeEvent, WebContents } from "electron"
import type { DesktopExtension } from "@opencode/desktop/extension"
import { BrowserPaneAction, BrowserPaneBounds } from "@opencode/nexus-ui/browser-pane"
import { Option, Schema } from "effect"
import { channels } from "../shared/api"
import { AccountRequest, TabRequest } from "../shared/schema"
import type { Credentials } from "../shared/schema"
import type { DesktopTabInitialization, ExternalDesktopTab } from "./desktop-tabs"
import type { createNexusRenderer } from "./nexus-renderer"

type Client =
  | { role: "bar"; request: (request: TabRequest) => void }
  | { role: "renderer"; initialization: DesktopTabInitialization }
  | { role: "site"; tab: ExternalDesktopTab; initialization: DesktopTabInitialization }
  | { role: "nexus"; nexus: Pick<ReturnType<typeof createNexusRenderer>, "browser" | "url"> }

function hasRole<Role extends Client["role"]>(
  client: Client | undefined,
  role: Role,
): client is Extract<Client, { role: Role }> {
  return client?.role === role
}

export function createNativeIpc(callbacks: {
  ssoBearerKey(): string | undefined
  accountUser(): Promise<unknown> | null
  siteUser(): Promise<unknown>
  signIn(credentials: typeof Credentials.Type): Promise<void>
}) {
  const clients = new Map<number, Client>()

  function register(contents: WebContents, client: Client) {
    const id = contents.id
    clients.set(id, client)
    contents.once("destroyed", () => clients.delete(id))
  }

  function requireClient<Role extends Client["role"]>(event: IpcMainInvokeEvent, role: Role) {
    const client = clients.get(event.sender.id)
    const frame = event.senderFrame

    if (!hasRole(client, role) || !frame || frame !== event.sender.mainFrame)
      throw new Error("Invalid desktop tab sender")
    if (hasRole(client, "site") && new URL(frame.url).origin !== new URL(client.tab.url).origin)
      throw new Error("Invalid desktop tab origin")
    return { client, frame }
  }

  function requireBrowser(event: IpcMainInvokeEvent) {
    const caller = requireClient(event, "nexus")
    const sender = new URL(caller.frame.url)

    sender.hash = ""
    if (sender.href !== caller.client.nexus.url) throw new Error("Invalid Nexus Browser origin")
    return caller.client.nexus.browser
  }

  function rendererData(contents: WebContents) {
    const client = clients.get(contents.id)
    const key = callbacks.ssoBearerKey()

    return {
      ...(client && "initialization" in client ? client.initialization : {}),
      ...(key ? { ssoJwtSecretKey: key } : {}),
    }
  }

  const handlers: NonNullable<DesktopExtension["ipc"]> = (host) => ({
    [channels.railRequest]: (event, action, value) => {
      const { client } = requireClient(event, "bar")
      return client.request(Schema.decodeUnknownSync(TabRequest)({ action, value }))
    },
    [channels.account]: async (event, action, credentials) => {
      requireClient(event, "renderer")
      const request = Schema.decodeUnknownOption(AccountRequest)({ action, credentials })

      if (Option.isNone(request)) throw new Error("Invalid account request")
      if (request.value.action === "current-user") return callbacks.accountUser()
      return callbacks.signIn(request.value.credentials)
    },
    // Compatibility for existing sites: only the registered top-level configured origin may call these.
    [channels.siteInitialization]: async (event) => {
      const { client } = requireClient(event, "site")
      const connection = await host.connection()
      requireClient(event, "site")
      return {
        url: connection.url,
        ...(client.tab.localServer ? { password: connection.password } : {}),
        ...rendererData(event.sender),
      }
    },
    [channels.siteCurrentUser]: (event) => {
      requireClient(event, "site")
      return callbacks.siteUser()
    },
    [channels.nexusRefresh]: (event) => requireBrowser(event).refresh(),
    [channels.nexusLayout]: (event, bounds) =>
      requireBrowser(event).layout(Schema.decodeUnknownSync(BrowserPaneBounds)(bounds)),
    [channels.nexusCommand]: (event, action) =>
      requireBrowser(event).command(Schema.decodeUnknownSync(BrowserPaneAction)(action)),
  })

  const request: NonNullable<DesktopExtension["request"]> = async (contents, method) => {
    if (clients.get(contents.id)?.role !== "renderer") throw new Error("Invalid account sender")
    if (method !== "account.current-user") throw new Error("Unknown extension request")
    return callbacks.accountUser()
  }

  return { register, handlers, request, rendererData }
}
