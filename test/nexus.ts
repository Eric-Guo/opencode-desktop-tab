import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { WebContents } from "electron"
import { createDesktopBridge } from "@opencode/nexus-ui/desktop"
import { createNexusSettings, nexusConfiguration } from "../src/main/nexus-settings"
import { NativeSetup, type NexusUpdate } from "../src/shared/settings"
import { nativeConfiguration } from "../src/main/nexus-native"
import { copy } from "../src/shared/copy"
import { createStorage } from "../../desktop/src/main/plugin/storage"
import { createStateStore } from "../../desktop/src/main/storage/state"
import type { StateStore } from "../../desktop/src/main/storage/state"
import type { Database } from "../../desktop/src/main/storage/database"

export async function nexusFixture(directory: string, db: Database) {
  const calls: string[] = []
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json")
    if (request.url === "/status") {
      assert.equal(request.headers.authorization, "Bearer rho-control-fixture")
      response.end(
        JSON.stringify({
          identity: { user_public_id: "agent", handle: "rho" },
          workspace: { public_id: "workspace", name: "Fixture workspace" },
          profile: { default_model: "fixture/model" },
        }),
      )
      return
    }

    calls.push(request.headers.authorization ?? "")
    if (
      !["Bearer member-fixture", "Bearer replacement-fixture", "Bearer environment-fixture"].includes(
        request.headers.authorization ?? "",
      )
    ) {
      response.writeHead(401).end(JSON.stringify({ error: { code: "unauthorized" } }))
      return
    }
    if (request.url === "/agent_api/v1/profile") {
      response.end(
        JSON.stringify({
          member: { public_id: "human", kind: "human", handle: "human", role: "member" },
          credential: { plane: "member" },
          measured_at: "2026-11-07T00:00:00Z",
        }),
      )
      return
    }
    if (request.url === "/agent_api/v1/workspaces/workspace") {
      response.end(
        JSON.stringify({
          workspace: {
            public_id: "workspace",
            name: "Fixture workspace",
            state: "active",
            access_mode: "private",
            dedicated: false,
            lock_version: 1,
            created_at: "2026-11-07T00:00:00Z",
            updated_at: "2026-11-07T00:00:00Z",
            metadata: {},
            tool_provider_overrides: {},
            owner: { public_id: "human" },
            creator: { public_id: "human", kind: "human" },
          },
        }),
      )
      return
    }

    response.writeHead(404).end("{}")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert(address && typeof address === "object")
  const home = join(directory, "rho")
  await mkdir(join(home, "tmp"), { recursive: true })
  await writeFile(
    join(home, "tmp/announcement.json"),
    JSON.stringify({
      state: "active",
      endpoint: `http://127.0.0.1:${address.port}`,
      base_url: `http://127.0.0.1:${address.port}`,
      bearer: "rho-control-fixture",
    }),
  )
  const writer = createStateStore(db)
  const settings = createNexusSettings(
    createStorage(
      writer,
      () => {
        throw new Error("No legacy settings")
      },
      "sigmaagents",
      false,
    ),
  )
  assert.equal(settings.set({ home, token: "member-fixture" }).ok, true)
  writer.close()

  // A fresh storage reader and bridge must work before the settings plugin starts.
  const reader = createStateStore(db)
  const bridge = await createDesktopBridge(() => nexusConfiguration(reader))
  const connect = () => bridge(new Request("oc://renderer/api/7777/connection"))
  const response = await connect()
  assert.equal(response.status, 200, await response.clone().text())
  assert.deepEqual(await response.json(), {
    scope: JSON.stringify([`http://127.0.0.1:${address.port}`, "human", "workspace", "agent"]),
    user: "human",
    agent: "rho",
    workspace: "Fixture workspace",
    model: "fixture/model",
    runner: null,
  })
  const stored = reader.get("plugin.sigmaagents", "nexus")!
  assert(!stored.includes("member-fixture"))
  reader.delete("plugin.sigmaagents", "nexus")
  reader.flush()
  assert.equal((await connect()).status, 503)

  return {
    origin: "http://127.0.0.1:" + address.port,
    home,
    stored,
    calls,
    connect,
    close() {
      reader.close()
      server.closeAllConnections()
      server.close()
    },
  }
}

export async function verifyNexusSettings(
  contents: WebContents,
  storage: StateStore,
  fixture: Awaited<ReturnType<typeof nexusFixture>>,
  bars: WebContents[],
  serviceURL: string,
) {
  const rpc = (method: string, input?: NexusUpdate | typeof NativeSetup.Type) =>
    contents.executeJavaScript(
      `window.fixtureRpc('PluginCall', ${JSON.stringify({ ipc: "sigmaagents.settings", method, ...(input ? { input } : {}) })})`,
    )
  const fill = (id: string, value: string) =>
    contents.executeJavaScript(`{
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event('input', {bubbles: true}));
  }`)

  const until = async (condition: string, target = contents) => {
    const deadline = Date.now() + 10000

    while (!(await target.executeJavaScript(condition))) {
      assert(Date.now() < deadline, `Nexus settings did not settle: ${condition}`)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  const visible = (expected: boolean) =>
    Promise.all(
      bars.map((bar) =>
        until(`Boolean(document.querySelector('#tabs button[title="Nexus UI"]')) === ${expected}`, bar),
      ),
    )

  await until("document.querySelector('#nexus-token')?.disabled === false")
  assert.equal((await rpc("getNexus")).tokenSource, "missing")
  await visible(false)
  assert.deepEqual(await rpc("setNexus", { home: "relative/path", token: "member-fixture" }), {
    ok: false,
    error: "home",
  })
  await visible(false)
  assert.equal(await contents.executeJavaScript("document.querySelector('#nexus-token').type"), "password")
  await fill("nexus-token", "member-fixture")
  await fill("nexus-home", fixture.home)
  await contents.executeJavaScript("window.dispatchEvent(new Event('focus'))")
  assert.equal(await contents.executeJavaScript("document.querySelector('#nexus-token').value"), "member-fixture")
  await contents.executeJavaScript("document.querySelector('#nexus-save').click()")
  await until(
    `document.querySelector('#nexus-status').textContent === ${JSON.stringify(copy.nexusSaved)} && !document.querySelector('#nexus-token').disabled`,
  )
  assert.equal(await contents.executeJavaScript("document.querySelector('#nexus-token').value"), "")
  assert.deepEqual(await rpc("getNexus"), {
    home: fixture.home,
    effectiveHome: fixture.home,
    savedToken: true,
    tokenSource: "saved",
  })
  assert(!storage.get("plugin.sigmaagents", "nexus")!.includes("member-fixture"))
  await visible(true)
  assert.equal((await fixture.connect()).status, 200)

  process.env.NEXUS_MEMBER_TOKEN = "environment-fixture"
  process.env.RHO_HOME = fixture.home
  const encrypted = JSON.parse(storage.get("plugin.sigmaagents", "nexus")!).encryptedToken
  assert.equal((await rpc("setNexus", { home: "~/nexus-fixture" })).ok, true)
  assert.equal((await rpc("getNexus")).home, join(homedir(), "nexus-fixture"))
  assert.equal(JSON.parse(storage.get("plugin.sigmaagents", "nexus")!).encryptedToken, encrypted)
  assert.equal((await rpc("setNexus", { home: fixture.home })).ok, true)
  assert.equal((await fixture.connect()).status, 200)
  assert.equal(fixture.calls.at(-1), "Bearer member-fixture")
  assert.equal((await rpc("setNexus", { home: fixture.home, token: "replacement-fixture" })).ok, true)
  assert.equal((await fixture.connect()).status, 200)
  assert.equal(fixture.calls.at(-1), "Bearer replacement-fixture")
  assert(!JSON.stringify(await rpc("getNexus")).includes("replacement-fixture"))

  for (const input of [null, {}, { home: 5 }, { home: "", token: 5 }]) {
    await assert.rejects(
      () =>
        contents.executeJavaScript(
          `window.fixtureRpc('PluginCall', ${JSON.stringify({ ipc: "sigmaagents.settings", method: "setNexus", input })})`,
        ),
      /input/,
    )
  }
  assert.deepEqual(await rpc("setNexus", { home: "relative/path" }), { ok: false, error: "home" })
  assert.equal((await rpc("getNexus")).home, fixture.home)
  await visible(true)

  delete process.env.NEXUS_MEMBER_TOKEN
  assert.equal((await rpc("setNexus", { home: fixture.home, token: null })).ok, true)
  await visible(false)
  assert.equal((await rpc("setNexus", { home: fixture.home, token: "replacement-fixture" })).ok, true)
  await visible(true)
  process.env.NEXUS_MEMBER_TOKEN = "environment-fixture"

  await contents.executeJavaScript(
    "document.querySelector('#nexus-clear-token').click(); document.querySelector('#nexus-save').click()",
  )
  await until(
    "document.querySelector('#nexus-token-source').textContent.includes('NEXUS_MEMBER_TOKEN') && !document.querySelector('#nexus-token').disabled",
  )
  assert.equal((await rpc("getNexus")).tokenSource, "environment")
  await visible(true)
  assert.equal((await fixture.connect()).status, 200)
  assert.equal(fixture.calls.at(-1), "Bearer environment-fixture")
  await fill("nexus-home", join(fixture.home, "offline"))
  await contents.executeJavaScript("document.querySelector('#nexus-save').click()")
  await until("!document.querySelector('#nexus-token').disabled && document.querySelector('#nexus-save').disabled")
  assert.equal((await rpc("getNexus")).home, join(fixture.home, "offline"))
  await contents.executeJavaScript("document.querySelector('#nexus-reset').click()")
  await until("document.querySelector('#nexus-home').value === '' && !document.querySelector('#nexus-token').disabled")
  assert.deepEqual(await rpc("getNexus"), {
    home: "",
    effectiveHome: fixture.home,
    savedToken: false,
    tokenSource: "environment",
  })
  await visible(true)
  delete process.env.NEXUS_MEMBER_TOKEN
  delete process.env.RHO_HOME
  await rpc("resetNexus")
  await visible(false)
  await until("Boolean(document.getElementById('nexus-native-origin'))")
  const ready = await rpc("pairNative", {
    origin: fixture.origin,
    token: "member-fixture",
    model: "test/model",
    workspace: "workspace",
    directory: fixture.home,
  })
  assert.equal(ready.state, "ready")
  await visible(true)
  const raw = storage.get("plugin.sigmaagents", "nexus-native")!
  assert(raw && !raw.includes("member-fixture"))
  const native = await createDesktopBridge(
    () => nativeConfiguration(storage, async () => ({ url: serviceURL, password: "fixture-password" }))!,
  )
  const response = await native(new Request("oc://renderer/api/7777/connection"))
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal(JSON.parse((await response.json()).scope)[0], fixture.origin)
  await rpc("disconnectNative")
  await visible(false)
  assert(!storage.get("plugin.sigmaagents", "nexus-native"))
  console.info(
    "Native Nexus verified: authenticated service pairing, encrypted Human credential, tab bridge and disconnect",
  )
  console.info(
    "Nexus settings verified: encrypted persistence, startup discovery, runtime changes, environment fallback, offline save and reset",
  )
}
