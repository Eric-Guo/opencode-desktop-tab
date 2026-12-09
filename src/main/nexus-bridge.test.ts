import { expect, test } from "bun:test"
import { createNexusBridgeLifetime } from "./nexus-bridge"

test("failed bridge startup releases its slot for another request", async () => {
  const startup = Promise.withResolvers<{ dispose(): Promise<void> }>()
  const bridge = { dispose: async () => {} }
  let starts = 0
  const lifetime = createNexusBridgeLifetime(async () => {
    starts++
    return starts === 1 ? startup.promise : bridge
  })

  const first = lifetime.get()
  const peer = lifetime.get()
  expect(first).toBe(peer)
  startup.reject(new Error("Bridge startup failed"))
  await expect(first).rejects.toThrow("Bridge startup failed")
  await expect(lifetime.get()).resolves.toBe(bridge)
  expect(starts).toBe(2)
  await lifetime.close()
})

test("closing the last owner disposes a pending bridge without restarting it", async () => {
  const startup = Promise.withResolvers<{ dispose(): Promise<void> }>()
  let starts = 0
  let disposed = 0
  const lifetime = createNexusBridgeLifetime(() => {
    starts++
    return startup.promise
  })

  const request = lifetime.get()
  const closed = lifetime.close()
  await expect(lifetime.get()).rejects.toThrow("Nexus bridge is closed")
  startup.resolve({
    async dispose() {
      disposed++
    },
  })
  await request
  await closed
  await lifetime.close()
  expect(starts).toBe(1)
  expect(disposed).toBe(1)
})
