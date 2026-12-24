import type { DesktopExtensionServices } from "@opencode/desktop/extension"
import type { ServerEndpoint } from "@opencode/plugin/gui/main"
import { net } from "electron"
import { Effect } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { OpenCode } from "@opencode/client/effect"

export function serviceEndpoint(
  connection: Awaited<ReturnType<DesktopExtensionServices["connection"]>>,
): Pick<ServerEndpoint, "url" | "headers"> & { managedRelay?: true } {
  const managed = connection.password === null && connection.managedRelay && /^http:\/\/127\.0\.0\.1:[1-9]\d*$/.test(connection.url)
  if (!connection.password && !managed)
    throw new Error("The local OpenCode service is unavailable.")
  return {
    url: connection.url,
    managedRelay: connection.managedRelay,
    headers: connection.password
      ? { authorization: "Basic " + Buffer.from("opencode:" + connection.password).toString("base64") }
      : {},
  }
}

/** Resolve the endpoint at the call site: a reconnect replaces its credentials. */
export const serviceClient = Effect.fn("DesktopTab.serviceClient")(function* (endpoint: {
  url: string
  managedRelay?: true
  headers: Readonly<Record<string, string>>
}) {
  const http = yield* HttpClient.HttpClient

  // Chromium network-service sockets do not belong to the Electron main process checked by the relay.
  const transport = endpoint.managedRelay
    ? HttpClient.transformResponse(http, Effect.provideService(FetchHttpClient.Fetch, fetch))
    : http
  return yield* OpenCode.make({ baseUrl: endpoint.url }).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.mapRequest(transport, HttpClientRequest.setHeaders(endpoint.headers)),
    ),
  )
})

export const electronHttp = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(FetchHttpClient.layer),
    // SAFETY: the client only calls fetch; Electron does not use Bun's ambient preconnect property.
    Effect.provideService(FetchHttpClient.Fetch, ((input, init) =>
      net.fetch(input instanceof Request ? input : input.toString(), init)) as typeof fetch),
  )
