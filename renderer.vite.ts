import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig, normalizePath, type Plugin } from "vite"

const railRoot = normalizePath(fileURLToPath(new URL("./src/renderer/", import.meta.url)))

const renderers = ["7777", "plm-meeting", "nexus-ui"].map((name) => ({
  name,
  root: normalizePath(fileURLToPath(new URL(`../${name}/`, import.meta.url))),
}))

// Load the branch entry points in the host's graph so their workspace dependencies share chunks.
const paths = { primary: "" }

const agents: Plugin = {
  name: "desktop-tab:shared-renderers",
  apply: "build",
  enforce: "pre",
  config: {
    order: "post",
    handler(config) {
      const aliases = Array.isArray(config.resolve?.alias)
        ? config.resolve.alias
        : Object.entries(config.resolve?.alias ?? {}).map(([find, replacement]) => ({ find, replacement }))
      const primary = aliases.find((alias) => alias.find === "@")

      if (!primary) throw new Error("The desktop renderer must configure its @ alias")

      paths.primary = primary.replacement

      return {
        resolve: { alias: { "@": "#desktop-tab-source" } },
        build: {
          manifest: true,
          rolldownOptions: {
            input: {
              rail: normalizePath(resolve(config.root ?? process.cwd(), "desktop-tab/tabbar.html")),
              ...Object.fromEntries(
                renderers.map((renderer) => [
                  renderer.name,
                  normalizePath(resolve(config.root ?? process.cwd(), "sigma-agents", `${renderer.name}.html`)),
                ]),
              ),
            },
          },
        },
      }
    },
  },
  async resolveId(id, importer) {
    if (normalizePath(id).endsWith("/desktop-tab/tabbar.html")) return id
    if (renderers.some((renderer) => normalizePath(id).endsWith(`/sigma-agents/${renderer.name}.html`))) return id

    if (!id.startsWith("#desktop-tab-source/")) return

    const renderer = renderers.find((renderer) => importer && normalizePath(importer).startsWith(renderer.root))

    return this.resolve(
      resolve(renderer ? `${renderer.root}src` : paths.primary, id.slice("#desktop-tab-source/".length)),
      importer,
      {
        skipSelf: true,
      },
    )
  },
  load(id) {
    if (normalizePath(id).endsWith("/desktop-tab/tabbar.html")) {
      this.addWatchFile(`${railRoot}tabbar.html`)
      return readFileSync(`${railRoot}tabbar.html`, "utf8").replace(
        'src="./tabbar.tsx"',
        `src="/@fs/${railRoot}tabbar.tsx"`,
      )
    }
    const renderer = renderers.find((renderer) => normalizePath(id).endsWith(`/sigma-agents/${renderer.name}.html`))

    if (!renderer) return

    this.addWatchFile(`${renderer.root}index.html`)
    this.addWatchFile(`${renderer.root}public/oc-theme-preload.js`)

    return readFileSync(`${renderer.root}index.html`, "utf8")
      .replace('src="/src/entry.tsx"', `src="/@fs/${renderer.root}src/entry.tsx"`)
      .replace(
        /<script id="oc-theme-preload-script" src="(?:\/|\.\/)oc-theme-preload\.js"><\/script>/,
        () =>
          `<script id="oc-theme-preload-script">${readFileSync(`${renderer.root}public/oc-theme-preload.js`, "utf8")}</script>`,
      )
  },
}

export default defineConfig({ plugins: [agents] })
