import { safeStorage } from "electron"
import { Effect, Schema } from "effect"
import type { DesktopExtensionServices, DesktopExtensionStore } from "@opencode/desktop/extension"
import type { serviceClient } from "./service-client"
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

export class NativeFailure extends Schema.TaggedError<NativeFailure>()("NativeFailure", {
  reason: Schema.Literals(["nativeTokenRequired", "nativeStorageUnavailable", "nativeOriginChanged"]),
}) {}

export const pairNative = Effect.fn("DesktopTab.pairNative")(function* (
  storage: Storage,
  service: Effect.Success<ReturnType<typeof serviceClient>>["experimental"]["nexus"],
  setup: typeof NativeSetup.Type,
) {
  if (!setup.token.trim()) return yield* Effect.fail(new NativeFailure({ reason: "nativeTokenRequired" }))
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
  )
    return yield* Effect.fail(new NativeFailure({ reason: "nativeStorageUnavailable" }))

  const origin = yield* Effect.try(() => new URL(setup.origin.trim()).origin)
  const current = yield* service.status()
  const status =
    current.state === "unpaired"
      ? yield* service.pair({
          origin,
          model: setup.model.trim(),
          directory: setup.directory.trim(),
          workspace: setup.workspace.trim(),
        })
      : current
  if (status.origin !== origin) return yield* Effect.fail(new NativeFailure({ reason: "nativeOriginChanged" }))

  const token = safeStorage.encryptString(setup.token.trim()).toString("base64")
  storage
    .store("nexus-native", { schema: Record, initial: { origin: "", token: "" } })
    .set({ origin: status.origin, token })
  return status
})
