import { safeStorage } from "electron"
import { homedir } from "node:os"
import { isAbsolute, join, normalize } from "node:path"
import { Schema } from "effect"
import type { DesktopExtensionStore } from "@opencode/desktop/extension"
import type { Storage } from "@opencode/plugin/gui/main"
import type { NexusResult, NexusStatus, NexusUpdate } from "../shared/settings"

const Record = Schema.Struct({ home: Schema.String, encryptedToken: Schema.NullOr(Schema.String) })

const initial = () => ({ home: "", encryptedToken: null })

const key = "nexus"

export function createNexusSettings(storage: Storage) {
  const store = storage.store(key, { schema: Record, initial: initial() })
  const get = (): NexusStatus => ({
    home: store.value.home,
    effectiveHome: store.value.home || process.env.RHO_HOME || join(homedir(), ".rho"),
    savedToken: store.value.encryptedToken !== null,
    tokenSource:
      store.value.encryptedToken !== null ? "saved" : process.env.NEXUS_MEMBER_TOKEN ? "environment" : "missing",
  })

  return {
    get,
    set(input: NexusUpdate): NexusResult {
      const home = input.home.trim()
      const expanded = home === "~" ? homedir() : home.startsWith("~/") ? join(homedir(), home.slice(2)) : home

      if (expanded && (!isAbsolute(expanded) || expanded.includes("\0"))) return { ok: false, error: "home" }

      const token = input.token?.trim()

      if (
        token &&
        (!safeStorage.isEncryptionAvailable() ||
          (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text"))
      )
        return { ok: false, error: "encryption" }

      try {
        const encryptedToken = token ? safeStorage.encryptString(token).toString("base64") : undefined

        store.set({
          home: expanded ? normalize(expanded) : "",
          encryptedToken: input.token === null ? null : (encryptedToken ?? store.value.encryptedToken),
        })

        return { ok: true, value: get() }
      } catch {
        return { ok: false, error: "storage" }
      }
    },
    reset(): NexusResult {
      try {
        store.set(initial())

        return { ok: true, value: get() }
      } catch {
        return { ok: false, error: "storage" }
      }
    },
  }
}

export function nexusConfiguration(storage: DesktopExtensionStore) {
  // Main plugin storage documents this shared namespace. Read it directly so a restored
  // Nexus tab can connect before the settings plugin has activated.
  const raw = storage.get("plugin.sigmaagents", key)
  const record = raw === null ? initial() : Schema.decodeUnknownSync(Schema.fromJsonString(Record))(raw)

  return {
    home: record.home || process.env.RHO_HOME,
    token:
      record.encryptedToken === null
        ? process.env.NEXUS_MEMBER_TOKEN
        : safeStorage.decryptString(Buffer.from(record.encryptedToken, "base64")),
  }
}
