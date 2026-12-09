export function createNexusBridgeLifetime<T extends { dispose(): Promise<void> }>(start: () => Promise<T>) {
  let pending: Promise<T> | undefined
  let disposal: Promise<void> | undefined

  return {
    get() {
      if (disposal) return Promise.reject(new Error("Nexus bridge is closed"))

      pending ??= start().catch((error: unknown) => {
        pending = undefined
        throw error
      })
      return pending
    },
    close() {
      // A bridge that finishes starting after its last owner closes still needs disposal.
      return (disposal ??=
        pending?.then(
          (bridge) => bridge.dispose(),
          () => undefined,
        ) ?? Promise.resolve())
    },
  }
}
