import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { WebContents } from "electron"
import { createDesktopBridge } from "@opencode/nexus-ui/desktop"
import type { NativeSetup } from "../src/shared/settings"
import { settingsMessages } from "../src/shared/settings-copy"
import { nativeConfiguration } from "../src/main/nexus-native"
import type { StateStore } from "../../desktop-electron/src/main/storage/state"

export async function nexusFixture(directory: string) {
  const calls: string[] = []
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json")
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
  return {
    origin: "http://127.0.0.1:" + address.port,
    directory,
    calls,
    close() {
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
  const rpc = (method: string, input?: typeof NativeSetup.Type) =>
    contents.executeJavaScript(
      `window.fixtureRpc('PluginCall', ${JSON.stringify({ ipc: "sigmaagents.settings", method, ...(input ? { input } : {}) })})`,
    )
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

  await visible(false)
  await until("Boolean(document.getElementById('nexus-native-origin'))")
  const setup = {
    origin: fixture.origin,
    token: "member-fixture",
    model: "test/model",
    workspace: "workspace",
    directory: fixture.directory,
  }
  const pair = (input: typeof NativeSetup.Type) =>
    contents.executeJavaScript(`(() => {
      Object.entries(${JSON.stringify(input)}).forEach(([key, value]) => {
        const field = document.getElementById('nexus-native-' + key);
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const section = document.getElementById('nexus-native-origin').closest('section');
      const button = [...section.querySelectorAll('button')].find(
        (button) => button.textContent.trim() === ${JSON.stringify(settingsMessages.en.nativePair)}
      );
      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()`)

  assert.equal(await pair({ ...setup, token: "   " }), true)
  await until(`document.getElementById('nexus-native-origin').closest('section').querySelector('[role=status]')
    .textContent === ${JSON.stringify(settingsMessages.en.nativeTokenRequired)}`)
  assert.equal(await rpc("nativeStatus").then((status) => status.state), "unpaired")
  assert(!storage.get("plugin.sigmaagents", "nexus-native"))
  await visible(false)

  assert.equal(await pair(setup), true)
  await until("document.getElementById('nexus-native-token').value === ''")
  const ready = await rpc("nativeStatus")
  assert.equal(ready.state, "ready")
  await visible(true)
  const raw = storage.get("plugin.sigmaagents", "nexus-native")!
  assert(raw && !raw.includes("member-fixture"))
  assert.deepEqual(
    await rpc("pairNative", { ...setup, origin: "https://nexus.invalid", token: "replacement-fixture" }),
    {
      _tag: "NativeFailure",
      reason: "nativeOriginChanged",
    },
  )
  assert.equal(storage.get("plugin.sigmaagents", "nexus-native"), raw)
  await visible(true)

  const native = await createDesktopBridge(
    () => nativeConfiguration(storage, async () => ({ url: serviceURL, password: "fixture-password" }))!,
  )
  const response = await native(new Request("oc://renderer/api/7777/connection"))
  assert.equal(response.status, 200, await response.clone().text())
  assert.equal(JSON.parse((await response.json()).scope)[0], fixture.origin)
  await native.dispose()
  await rpc("disconnectNative")
  await visible(false)
  assert(!storage.get("plugin.sigmaagents", "nexus-native"))
  console.info(
    "Native Nexus verified: authenticated service pairing, encrypted Human credential, tab bridge and disconnect",
  )
}
