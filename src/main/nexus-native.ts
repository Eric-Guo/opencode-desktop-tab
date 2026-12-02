import { safeStorage } from "electron"
import { Effect, Schema } from "effect"
import type { DesktopExtensionServices, DesktopExtensionStore } from "@opencode/desktop/extension"
import type { serviceClient } from "./service-client"
import type { Storage } from "@opencode/plugin/gui/main"
import { NativeSetup } from "../shared/settings"

const key = "nexus-native"
const namespace = "plugin.sigmaagents"
const Record = Schema.Struct({ origin: Schema.String, token: Schema.String })
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Record))

/** The rail only needs presence, including before the settings plugin starts. */
export function hasNativePairing(storage: DesktopExtensionStore) {
  return Boolean(storage.get(namespace, key))
}

export function forgetNativePairing(storage: Storage) {
  storage.remove(key)
}

export function nativeConfiguration(
  storage: DesktopExtensionStore,
  connection: DesktopExtensionServices["connection"],
) {
  const raw = storage.get(namespace, key)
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
  storage.store(key, { schema: Record, initial: { origin: "", token: "" } }).set({ origin: status.origin, token })
  return status
})
