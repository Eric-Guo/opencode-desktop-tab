/** Finish synchronous teardown before reporting failures to the window owner. */
export function disposeAll(steps: readonly (() => void)[]) {
  const errors: unknown[] = []

  for (const step of steps) {
    try {
      step()
    } catch (error) {
      errors.push(error)
    }
  }

  if (errors.length) throw new AggregateError(errors, "Desktop tab cleanup failed")
}
