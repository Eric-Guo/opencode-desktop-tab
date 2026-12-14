import { existsSync, readFileSync, realpathSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"

export function configureEnvironment(resourcesPath: string, packaged: boolean, env: NodeJS.ProcessEnv) {
  const bundled = join(resourcesPath, "thape-config")
  const directory = env.OPENCODE_CONFIG_DIR?.trim()
  // Existing shell profiles may still export the former Electron resources path.
  const moved = directory && resolve(directory, "../../../desktop-electron/resources/thape-config")
  const configured =
    moved &&
    directory &&
    resolve(directory) === resolve(moved, "../../../desktop/resources/thape-config") &&
    isDistributionDirectory(moved, bundled)
      ? moved
      : directory
  const distribution = configured && isDistributionDirectory(configured, bundled)
  env.OPENCODE_CONFIG_DEFAULTS_DIR = !packaged && distribution ? configured : bundled
  // A known distribution export supplies defaults, while arbitrary custom global directories retain precedence.
  if (distribution) delete env.OPENCODE_CONFIG_DIR
  return !packaged && configured ? configured : bundled
}

function isDistributionDirectory(directory: string, bundled: string) {
  if (resolve(directory) === resolve(bundled)) return true

  // Resolve aliases before checking the source package's fixed resource layout. Unknown or unreadable paths stay custom.
  try {
    const source = realpathSync(directory)
    if (existsSync(bundled) && source === realpathSync(bundled)) return true
    if (basename(source) !== "thape-config" || basename(dirname(source)) !== "resources") return false
    const desktop = dirname(dirname(source))
    if (!existsSync(join(desktop, "electron.vite.config.ts"))) return false
    const metadata: unknown = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"))
    return (
      typeof metadata === "object" && metadata !== null && "name" in metadata && metadata.name === "@opencode/desktop"
    )
  } catch {
    return false
  }
}
