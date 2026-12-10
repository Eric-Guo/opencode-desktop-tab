import { afterEach, expect, test } from "bun:test"
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build, loadConfigFromFile, type Manifest } from "vite"

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

// Loading the Vite config and building all renderer entries can exceed Bun's default timeout on CI.
test("shares desktop and agent dependencies while preserving branch aliases, themes, and lazy imports", async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "desktop-tab-renderers-")))
  directories.push(directory)
  const agents = ["7777", "plm-meeting", "nexus-ui"]
  const renderers = ["desktop", ...agents]

  await Bun.write(
    join(directory, "desktop-tab/renderer.vite.ts"),
    Bun.file(new URL("../renderer.vite.ts", import.meta.url)),
  )
  await symlink(
    await realpath(new URL("../node_modules", import.meta.url)),
    join(directory, "desktop-tab/node_modules"),
    process.platform === "win32" ? "junction" : "dir",
  )
  await Promise.all([
    Bun.write(
      join(directory, "desktop-tab/src/renderer/tabbar.html"),
      '<html><script type="module" src="./tabbar.tsx"></script></html>',
    ),
    Bun.write(join(directory, "desktop-tab/src/renderer/tabbar.tsx"), 'document.body.textContent = "Rail"'),
    Bun.write(join(directory, "desktop-tab/package.json"), '{"type":"module"}'),
    Bun.write(join(directory, "shared.ts"), "export const shared = Math.random()"),
    ...renderers.flatMap((name) => [
      Bun.write(
        join(directory, name, "index.html"),
        '<!doctype html><html><head><link rel="icon" href="/favicon.svg"><script id="oc-theme-preload-script" src="/oc-theme-preload.js"></script></head><body><script type="module" src="/src/entry.tsx"></script></body></html>',
      ),
      Bun.write(
        join(directory, name, "src/entry.tsx"),
        'import { shared } from "../../shared"; import { label } from "@/label"; document.body.textContent = label + shared; document.body.onclick = async () => { document.title = (await import("@/lazy")).label }',
      ),
      Bun.write(join(directory, name, "src/label.ts"), `export const label = "${name} renderer"`),
      Bun.write(join(directory, name, "src/lazy.ts"), `export const label = "${name} lazy"`),
      Bun.write(join(directory, name, "public/oc-theme-preload.js"), `document.title = "${name} theme"`),
      Bun.write(join(directory, name, "public/favicon.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ]),
  ])

  const config = await loadConfigFromFile(
    { command: "build", mode: "production" },
    join(directory, "desktop-tab/renderer.vite.ts"),
  )
  const output = join(directory, "output")
  const result = await build({
    ...config!.config,
    configFile: false,
    root: join(directory, "desktop"),
    base: "./",
    logLevel: "silent",
    resolve: { alias: { "@": join(directory, "desktop/src") } },
    build: {
      outDir: output,
      rolldownOptions: { input: { main: join(directory, "desktop/index.html") } },
    },
  })
  const chunks = (Array.isArray(result) ? result : [result]).flatMap((bundle) =>
    "output" in bundle ? bundle.output.filter((file) => file.type === "chunk") : [],
  )
  expect(chunks.flatMap((chunk) => Object.keys(chunk.modules)).filter((id) => id.endsWith("/shared.ts"))).toHaveLength(
    1,
  )

  const manifest: Manifest = await Bun.file(join(output, ".vite/manifest.json")).json()
  const pages = ["index.html", ...agents.map((name) => `sigma-agents/${name}.html`)]
  const shared = manifest[pages[0]!]!.imports!.filter((id) =>
    pages.every((page) => manifest[page]!.imports!.includes(id)),
  )
  expect(shared.length).toBeGreaterThan(0)

  for (const [index, name] of renderers.entries()) {
    const entry = manifest[pages[index]!]!
    const html = await Bun.file(join(output, pages[index]!)).text()
    expect(await Bun.file(join(output, entry.file)).text()).toContain(`${name} renderer`)
    expect(entry.dynamicImports).toHaveLength(1)
    expect(await Bun.file(join(output, manifest[entry.dynamicImports![0]!]!.file)).text()).toContain(`${name} lazy`)

    if (name === "desktop") continue

    expect(html).toContain(`${name} theme`)
    expect(html).toContain('href="../favicon.svg"')
    expect(html).toContain(`../${entry.file}`)

    for (const id of shared) expect(html).toContain(`../${manifest[id]!.file}`)
  }
}, 30_000)
