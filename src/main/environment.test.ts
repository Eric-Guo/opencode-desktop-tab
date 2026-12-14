import { expect, test } from "bun:test"
import { join } from "node:path"
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { configureEnvironment } from "./environment"

test.each([undefined, "", "   "])("development defaults to THAPE config for %p", (configured) => {
  const env: NodeJS.ProcessEnv = { OPENCODE_CONFIG_DIR: configured }
  expect(configureEnvironment("resources", false, env)).toBe(join("resources", "thape-config"))
  expect(env).toEqual({
    OPENCODE_CONFIG_DIR: configured,
    OPENCODE_CONFIG_DEFAULTS_DIR: join("resources", "thape-config"),
  })
})

test("development preserves the configured directory", () => {
  const env: NodeJS.ProcessEnv = { OPENCODE_CONFIG_DIR: "  custom-config  ", UNRELATED: "keep" }
  expect(configureEnvironment("resources", false, env)).toBe("custom-config")
  expect(env).toEqual({
    OPENCODE_CONFIG_DIR: "  custom-config  ",
    OPENCODE_CONFIG_DEFAULTS_DIR: join("resources", "thape-config"),
    UNRELATED: "keep",
  })
})

test("packaged builds preserve an explicit custom global directory", () => {
  const env: NodeJS.ProcessEnv = { OPENCODE_CONFIG_DIR: "custom-config" }
  expect(configureEnvironment("resources", true, env)).toBe(join("resources", "thape-config"))
  expect(env).toEqual({
    OPENCODE_CONFIG_DIR: "custom-config",
    OPENCODE_CONFIG_DEFAULTS_DIR: join("resources", "thape-config"),
  })
})

test.each([true, false])(
  "known distribution exports stay below user configuration when packaged=%p",
  async (packaged) => {
    const root = await mkdtemp(join(tmpdir(), "desktop-tab-environment-"))
    try {
      const source = join(root, "packages/desktop-electron/resources/thape-config")
      await mkdir(source, { recursive: true })
      await Bun.write(join(root, "packages/desktop-electron/package.json"), JSON.stringify({ name: "@opencode/desktop" }))
      await Bun.write(join(root, "packages/desktop-electron/electron.vite.config.ts"), "export default {}")
      const legacy: NodeJS.ProcessEnv = { OPENCODE_CONFIG_DIR: join(root, "packages/desktop/resources/thape-config") }
      configureEnvironment(join(root, "installed"), packaged, legacy)
      expect(legacy.OPENCODE_CONFIG_DIR).toBeUndefined()
      expect(legacy.OPENCODE_CONFIG_DEFAULTS_DIR).toBe(packaged ? join(root, "installed/thape-config") : source)
      await symlink(source, join(root, "alias"), process.platform === "win32" ? "junction" : "dir")
      for (const configured of [source, join(root, "alias"), join(root, "installed/thape-config")]) {
        const env: NodeJS.ProcessEnv = { OPENCODE_CONFIG_DIR: configured, UNRELATED: "keep" }
        const bundled = join(root, "installed/thape-config")
        expect(configureEnvironment(join(root, "installed"), packaged, env)).toBe(packaged ? bundled : configured)
        expect(env).toEqual({ OPENCODE_CONFIG_DEFAULTS_DIR: packaged ? bundled : configured, UNRELATED: "keep" })
      }
      await Bun.write(join(root, "packages/desktop-electron/package.json"), JSON.stringify({ name: "custom-package" }))
      const custom: NodeJS.ProcessEnv = { OPENCODE_CONFIG_DIR: source }
      configureEnvironment(join(root, "installed"), packaged, custom)
      expect(custom.OPENCODE_CONFIG_DIR).toBe(source)
      expect(custom.OPENCODE_CONFIG_DEFAULTS_DIR).toBe(join(root, "installed/thape-config"))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)
