import assert from "node:assert/strict"
import type { IncomingMessage, ServerResponse } from "node:http"
import { Effect, Schema } from "effect"
import { Browser } from "@opencode/gui-plugins/browser/desktop"
import { BrowserTunnel } from "../../plugin-browser/src/tunnel"

const sessionID = "ses_nexus_browser_fixture"
const prefix = "/api/rpc/experimental.browser/"
const authorization = "Basic " + Buffer.from("opencode:fixture-password").toString("base64")
const RPC = Schema.Struct({
  input: Schema.Struct({
    sessionID: Schema.String,
    connectionID: Schema.String,
    state: Schema.optional(Schema.Unknown),
    outcome: Schema.optional(Schema.Unknown),
    target: Schema.optional(Schema.Unknown),
    tunnelID: Schema.optional(Schema.String),
    data: Schema.optional(Schema.String),
    end: Schema.optional(Schema.Boolean),
  }),
})

export function nexusBrowserFixture(directory: string) {
  const streams = new Set<ServerResponse>()
  let connectionID: string | undefined
  let result: ReturnType<typeof Promise.withResolvers<Browser.Outcome>> | undefined
  let command: Browser.Command | undefined
  let inventory: Browser.State = { tabs: [], focusedTabID: null }
  let tunnel = BrowserTunnel.make()
  const control = (data: Browser.Control) => {
    const event = {
      id: "evt_nexus_browser",
      created: Date.now(),
      location: { directory },
      type: "rpc.experimental.browser.control",
      data,
    }
    streams.forEach((stream) => stream.write(`data: ${JSON.stringify(event)}\n\n`))
  }
  const json = (response: ServerResponse, data: object) =>
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data))

  return {
    async handle(request: IncomingMessage, response: ServerResponse) {
      const path = request.url?.split("?")[0]
      if (path === "/api/event" && request.url) {
        const types = new URL(request.url, "http://fixture").searchParams.getAll("types")
        if (!types.includes("rpc.experimental.browser.control")) return false

        assert.deepEqual(types, ["rpc.experimental.browser.control"])
        streams.add(response)
        response.on("close", () => streams.delete(response))
        response.setHeader("content-type", "text/event-stream")
        response.write('data: {"id":"evt_nexus_browser_connected","type":"server.connected","data":{}}\n\n')
        return true
      }

      if (path === "/nexus-browser-page") {
        response
          .writeHead(200, { "content-type": "text/html" })
          .end("<!doctype html><title>Nexus Browser fixture</title><h1>Native Nexus Browser page</h1>")
        return true
      }

      if (
        path !== "/api/experimental/nexus/extensions" &&
        path !== "/api/session/" + sessionID &&
        !path?.startsWith(prefix)
      )
        return false

      if (request.headers.authorization !== authorization) {
        response.writeHead(401).end()
        return true
      }

      if (path === "/api/experimental/nexus/extensions") {
        json(response, [
          {
            id: "nexus.browser",
            name: "Browser",
            description: "",
            configuration_version: 1,
            configuration_schema: {},
            enabled: true,
            active: true,
            ready: true,
            restart_required: false,
            configuration: { backend: "desktop", desktop_session: sessionID },
            diagnostics: [],
            tools: ["browser_navigate"],
          },
        ])
        return true
      }
      if (path === "/api/session/" + sessionID) {
        json(response, {
          data: {
            id: sessionID,
            projectID: "proj_desktop_fixture",
            title: "Nexus Browser",
            location: { directory },
            time: { created: 0, updated: 0 },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        })
        return true
      }

      assert(path)
      const method = path.slice(prefix.length)
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const { input } = Schema.decodeUnknownSync(Schema.fromJsonString(RPC))(Buffer.concat(chunks).toString())
      assert.equal(input.sessionID, sessionID)

      if (method === "attach") {
        connectionID = input.connectionID
        const id = connectionID
        tunnel = BrowserTunnel.make()
        const lease = tunnel
        response.on("close", () => {
          lease.dispose()
          if (connectionID === id) connectionID = undefined
        })
        control({ type: "attached", connectionID, version: 4 })
        return true
      }

      if (method === "state") {
        inventory = Schema.decodeUnknownSync(Browser.State)(input.state)
        json(response, {})
        return true
      }
      if (method === "command") {
        assert(command)
        json(response, { output: Schema.encodeSync(Browser.Command)(command) })
        return true
      }
      if (method === "result") {
        result?.resolve(Schema.decodeUnknownSync(Browser.Outcome)(input.outcome))
        json(response, {})
        return true
      }
      if (method === "tunnel.open") {
        const target = Schema.decodeUnknownSync(Browser.TunnelTarget)(input.target)
        assert.equal(target.host, "127.0.0.1")
        json(response, { output: await Effect.runPromise(tunnel.open(target)) })
        return true
      }
      if (method === "tunnel.read") {
        assert(input.tunnelID)
        const value = await Effect.runPromise(tunnel.read(input.tunnelID))
        json(response, { output: Schema.encodeSync(Browser.TunnelRead)(value) })
        return true
      }
      if (method === "tunnel.write") {
        assert(input.tunnelID && input.data !== undefined)
        await Effect.runPromise(tunnel.write(input.tunnelID, Buffer.from(input.data, "base64"), input.end === true))
      }
      if (method === "tunnel.close") {
        assert(input.tunnelID)
        tunnel.close(input.tunnelID)
      }
      json(response, {})
      return true
    },
    attached: () => !!connectionID,
    subscribed: () => streams.size > 0,
    disconnect: () => streams.forEach((stream) => stream.destroy()),
    inventory: () => inventory,
    async open(url: string) {
      assert(connectionID)
      result = Promise.withResolvers<Browser.Outcome>()
      command = { action: { type: "tabs.open", url }, files: [] }
      control({ type: "command", connectionID, requestID: "open-nexus-browser" })
      return result.promise
    },
  }
}
