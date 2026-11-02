import { mkdtemp, mkdir, cp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import electron from "electron"
import manifest from "../desktop-extension.json"

const directory = await mkdtemp(join(tmpdir(), "desktop-tab-smoke-"))
try {
  await symlink(new URL("../node_modules", import.meta.url).pathname, join(directory, "node_modules"))
  await mkdir(join(directory, "renderer/desktop-tab"), { recursive: true })
  await Promise.all(
    ["proxy-cert.pem", "proxy-key.pem"].map((file) =>
      cp(new URL(`../../desktop/test/fixture/${file}`, import.meta.url), join(directory, file)),
    ),
  )
  await cp(new URL("../src/renderer/tabbar.html", import.meta.url), join(directory, "renderer/desktop-tab/tabbar.html"))
  // Keep the production multi-entry pipeline: independent Bun builds hide shared-chunk failures in sandboxed preloads.
  const extensionRoot = fileURLToPath(new URL("../", import.meta.url))
  await Bun.write(
    join(directory, "extension/desktop-extension.json"),
    JSON.stringify({
      ...manifest,
      main: join(extensionRoot, manifest.main),
      renderer: join(extensionRoot, manifest.renderer),
      rendererConfig: join(extensionRoot, manifest.rendererConfig),
      preload: join(extensionRoot, manifest.preload),
      preloads: Object.fromEntries(
        Object.entries(manifest.preloads).map(([name, file]) => [name, join(extensionRoot, file)]),
      ),
      assets: {},
      builds: {},
    }),
  )
  const renderers = await Bun.spawn(
    [process.execPath, join(extensionRoot, "../desktop/test/fixture/build-renderers.ts"), directory],
    {
      cwd: join(extensionRoot, "../desktop"),
      env: { ...process.env, OPENCODE_DESKTOP_EXTENSION: join(directory, "extension") },
      stdio: ["ignore", "inherit", "inherit"],
    },
  ).exited
  if (renderers) throw new Error("Production renderer/preload build failed")
  const build = await Bun.build({
    entrypoints: [new URL("./electron-smoke.ts", import.meta.url).pathname],
    target: "node",
    format: "esm",
    external: ["electron", "jsonc-parser"],
    define: { "import.meta.env.OPENCODE_CHANNEL": '"dev"' },
    plugins: [
      {
        name: "fixture-playwright",
        setup(build) {
          build.onResolve({ filter: /\?raw$/ }, (args) => ({
            path: resolve(args.resolveDir, args.path.slice(0, -4)),
            namespace: "fixture-raw",
          }))
          build.onLoad({ filter: /.*/, namespace: "fixture-raw" }, async (args) => ({
            contents: await Bun.file(args.path).text(),
            loader: "text",
          }))
          build.onResolve({ filter: /^#desktop-main-extension$/ }, () => ({
            path: join(extensionRoot, "src/main/index.ts"),
          }))
          build.onResolve({ filter: /^(electron-updater|lighthouse|@lydell\/node-pty)$/ }, (args) => ({
            path: pathToFileURL(Bun.resolveSync(args.path, join(extensionRoot, "../desktop"))).href,
            external: true,
          }))
          // Packaging externalizes this dependency to the host's version, not the extension's.
          build.onResolve({ filter: /^electron-context-menu$/ }, () => ({
            path: pathToFileURL(Bun.resolveSync("electron-context-menu", join(extensionRoot, "../desktop"))).href,
            external: true,
          }))
          build.onResolve({ filter: /^@playwright\/test$/ }, () => ({
            path: pathToFileURL(Bun.resolveSync("@playwright/test", join(extensionRoot, "../app"))).href,
            external: true,
          }))
        },
      },
    ],
  })
  if (!build.success) throw new AggregateError(build.logs)
  await Bun.write(join(directory, "smoke.mjs"), build.outputs[0]!)
  // The temporary macOS profile must not prompt for access to the user's real Keychain.
  process.exitCode = await Bun.spawn(
    [String(electron), ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []), join(directory, "smoke.mjs")],
    {
      env: {
        ...process.env,
        DESKTOP_TAB_TEST_DIR: directory,
        DESKTOP_TAB_TEST_PROXY_ONLY: process.argv.includes("--proxy") ? "1" : "0",
      },
      stdio: ["ignore", "inherit", "inherit"],
      timeout: 90000,
    },
  ).exited
} finally {
  await rm(directory, { recursive: true, force: true })
}
