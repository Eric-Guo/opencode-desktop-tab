import { safeStorage } from "electron"
import { Schema } from "effect"
import type { DesktopExtensionServices, DesktopExtensionStore } from "@opencode/desktop/extension"
import { nexusService } from "@opencode/nexus-ui/desktop"
import type { Storage } from "@opencode/plugin/gui/main"
import { NativeSetup } from "../shared/settings"

const Record = Schema.Struct({ origin: Schema.String, token: Schema.String })
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Record))

export function nativeConfiguration(
  storage: DesktopExtensionStore,
  connection: DesktopExtensionServices["connection"],
) {
  const raw = storage.get("plugin.sigmaagents", "nexus-native")
  if (!raw) return {}
  const record = decode(raw)
  return {
    native: { origin: record.origin, connection },
    token: safeStorage.decryptString(Buffer.from(record.token, "base64")),
  }
}

export async function pairNative(storage: Storage, host: DesktopExtensionServices, setup: typeof NativeSetup.Type) {
  if (!setup.token.trim()) throw new Error("Enter the Human member token for this Nexus origin.")
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
  )
    throw new Error("Secure credential storage is unavailable.")
  const origin = new URL(setup.origin.trim()).origin
  const service = nexusService(await host.connection())
  const current = await service.status()
  const status =
    current.state === "unpaired"
      ? await service.pair({
          origin,
          model: setup.model.trim(),
          directory: setup.directory.trim(),
          workspace: setup.workspace.trim(),
        })
      : current
  if (status.origin !== origin) throw new Error("The paired Nexus origin changed. Refresh the connection.")
  const token = safeStorage.encryptString(setup.token.trim()).toString("base64")
  storage
    .store("nexus-native", { schema: Record, initial: { origin: "", token: "" } })
    .set({ origin: status.origin, token })
  return status
}
