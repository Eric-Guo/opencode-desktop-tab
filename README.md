# Desktop Tab

The optional SigmaAgents desktop shell for hosts implementing desktop extension API 1, including the `plugins` and `createPanel` hooks. This version requires a coordinated current desktop host. This is a separate Git repository checked out beside `packages/desktop-electron`, like `packages/7777`. It is an Electron desktop extension, not a server/tool plugin.

## Ownership

```mermaid
flowchart LR
  Desktop[OpenCode desktop host] --> Contract[Desktop extension API 1]
  Tabs[desktop-tab repository] --> Contract
  Tabs --> Sites[External sites and 7777]
```

OpenCode owns application lifecycle, managed service discovery, native menus, the main renderer's RPC transport, window recovery, appearance, and SQLite. Desktop Tab owns configuration, sidebar UI, tab view lifetimes, site navigation/permissions, encrypted cookie snapshots, THAPE SSO, and external-site preload APIs. Only `@opencode/desktop/extension` is imported from desktop, and it is a **type-only public contract**. There are no imports from desktop, app, core, or server internals.

Settings are a bundled `sigmaagents` GUI plugin with separate lazy main and window entries. Its
`Ipc.define` contract uses the host's MessagePort transport and primary-renderer authorization.
The main entry resolves the current service connection and uses the generated Effect client through
Electron's network stack; credentials stay in main. Settings reads are cancelled with their page
or plugin instance. The sidebar uses `createPanel` and retains its narrow preload, while external
site and account APIs remain compatible. The shared plugin declaration carries the existing copy;
conversation UI stays in the separate agent renderer packages.

Settings sections use pure request machines and window-local plugin memory. Non-secret edits survive closing
settings and reconnecting the plugin; passwords and member tokens are cleared when their form closes. Reads follow
the caller's lifetime. Accepted writes finish under the main plugin's lifetime, with serialized configuration and
Nexus changes and bounded request deadlines. Typed change events refresh the other windows and the originating
window if its call was cancelled before the write completed. Each rail reads native pairing presence from SQLite
when its window opens. Pairing and disconnecting update the open rails immediately.

The agent rail is a Solid entry in the combined renderer build, still served as `desktop-tab/tabbar.html` through
its isolated preload. Current API 1 hosts provide optional `connection` and `presentation` capabilities: presentation
contains only resolved theme/font variables, locale/direction, and host-owned stylesheet URLs. The primary renderer
alone can publish it. Older hosts retain the existing service callback and shared-style fallback. External sites
keep their narrow compatibility APIs and receive no GUI-plugin transport.

Tab selection and retention are a pure machine; native views and load operations belong to its driver. Cookie
partitions share one restoration/listener lease while their views exist. The Nexus partition closes its loopback
bridge when its final view closes, including when initialization finishes after the view was released.

The Nexus tab hosts its own Browser pane. Its isolated preload exposes tab
controls and the page's layout rectangle to the bundled Nexus renderer. Main
attaches the existing native Browser engine to the dedicated OpenCode session
configured in Nexus. The native page shares the Nexus tab's bounds and
visibility and is released along with the tab.

Its `environment` hook supplies `OPENCODE_CONFIG_DEFAULTS_DIR` for the bundled `thape-config` resources.
The server loads these distribution defaults before standard user configuration. An inherited
`OPENCODE_CONFIG_DIR` pointing to the bundled directory, or an identified OpenCode source package's
`resources/thape-config`, is demoted to distribution defaults. Other explicit custom directories,
project configuration, and managed settings retain their precedence; unrecognized paths stay custom.
The tab configuration still comes from the bundled directory in packaged builds, or the explicit
development configuration directory when supplied. Agents, skills, and plugins remain discoverable
from the distribution directory. The `beforeQuit` hook requests a service stop when exiting through
the account dialog. These hooks are optional additions to host API 1.

The implementation replaces the window-manager fork from `0ac1b09201^..089e35941c` with a small host adapter and a per-window tab controller. Updating sites, sidebar controls, SSO endpoints, or tab lifecycle no longer requires modifying OpenCode's window creation or IPC implementation.

## Develop and build

Place this checkout at `packages/desktop-tab` with renderer checkouts at `packages/7777`, `packages/plm-meeting`, and `packages/nexus-ui`. Run `bun install` from the OpenCode workspace. Both the native runtime and the tab use the packaged SDK in `packages/nexus-runtime/vendor`. The host package provides Electron and the public extension types.

From this directory:

```sh
bun dev
bun run build:extension
bun typecheck
bun test
bun run test:electron
```

`bun dev` starts the existing desktop development workflow with this extension selected. It accepts the desktop script's server options. `bun run build:extension` delegates to desktop's normal prebuild/build with the extension selected. The manifest's `rendererConfig` adds the agent source entries to the desktop renderer build, including when invoked directly from `packages/desktop-electron`. Desktop, 7777, PLM Meeting, and Nexus UI compile together and share dependency chunks and assets. Cybros BI reuses the 7777 entry. The Electron packager includes the assets and preloads from desktop's `out` directory.

The host's normal `build` selects an adjacent `desktop-tab` checkout automatically, so a root `bun turbo build`
produces the extension-enabled desktop with one desktop build. The explicit `build:extension` wrapper remains
uncached because its artifacts live in the sibling desktop package.

To start development directly from `packages/desktop-electron`:

```sh
OPENCODE_DESKTOP_EXTENSION=../desktop-tab bun run dev
```

The host's `dev` command rebuilds from source and defaults to the base desktop when the extension is not selected. A previous extension-enabled build does not change that default. An environment variable prefixed to one command applies only to that command; use the prefix again for each host command, or use this package's `dev` and `build:extension` scripts to select the extension automatically.

To build and package for macOS from `packages/desktop-electron`:

```sh
OPENCODE_DESKTOP_EXTENSION=../desktop-tab bun run build
OPENCODE_DESKTOP_EXTENSION=../desktop-tab bun run pack
```

After `bun run build:extension` from this package, you can go directly to the host packaging command above. Use `bun run pack` with the same extension selection and `OPENCODE_TARGET` as the build. Packaging consumes desktop's current `out` directory without rebuilding it; setting the variable only at packaging time cannot add the extension to a base desktop build.

If `OPENCODE_DESKTOP_EXTENSION` is already exported to this checkout's absolute path, no per-command prefix or
separate agent build is needed. From `packages/desktop-electron`, the Windows x64 release commands remain:

```sh
OPENCODE_TARGET=windows-x64 bun run build && \
OPENCODE_TARGET=windows-x64 bun run pack
```

For an already prepared sidecar, use `OPENCODE_DESKTOP_EXTENSION=../desktop-tab bunx --no-install electron-vite build` to rebuild Electron and all renderer assets. To build the base desktop, use `OPENCODE_DESKTOP_EXTENSION=none bun run build` from desktop. Set the extension environment variable in your distribution CI for the host build and packaging commands when selecting a different extension.

`desktop-extension.json` declares the main, preload, renderer, and asset entry points. The optional `rendererConfig` names a Vite config merged into the host renderer config. This extension's `renderer.vite.ts` adds `desktop-tab/tabbar.html`, `sigma-agents/7777.html`, `sigma-agents/plm-meeting.html`, and `sigma-agents/nexus-ui.html`, preserves each checkout's `@/` imports and theme preload, and emits all JavaScript, CSS, fonts, workers, and WASM under the host's common `assets/` directory. The host supplies the common public fonts and favicons. This requires a host that supports `rendererConfig`; runtime extension API 1 is unchanged. The host still supports `builds` and prebuilt `assets` for other extensions. Development preparation builds the combined renderer once so local tabs can load bundled HTML without separate dev servers. `ELECTRON_7777_RENDERER_URL` selects the 7777 development server for both 7777 and Cybros BI.

## Configuring web and local agents

Tabs are validated and normalized once in `src/main/desktop-tabs.ts` into three types. `type` is optional in JSONC, so existing configurations need no migration:

| Type      | Source                                          | Loading                                                                              |
| --------- | ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `primary` | Reserved `id: "opencode"`                       | Host's main renderer; always available for settings and sign-in                      |
| `web`     | `url` and `partition`                           | External view with the narrow site preload and existing navigation/permission policy |
| `local`   | `html`, optionally `devHtml` and `devServerEnv` | Bundled renderer created through the host's trusted renderer API                     |

Without `type`, `opencode` selects the primary renderer, `url` selects a web tab, and `html` selects a local tab. Unknown types, incomplete sources, and mixed web/local source fields are rejected with the config filename and entry index. `localServer` belongs to web tabs: it enables their existing local-service access and does not change the tab's type. `localNexus` belongs to local tabs: it selects the Nexus renderer and bridge for that tab.

`id` identifies the tab and its view lifetime. `localAgent` selects the agent supplied to that view; it need not match the tab ID or the renderer asset directory. All three types support `localAgent`, `welcomeText`, `suggestedQuestions`, and `storageKeys`. Multiple local agents can reuse the same `html` bundle with different IDs and initialization data. `skipDisplay`, `releaseWhenLostFocus`, and `systemControlColor` retain their existing behavior.

For example, future entries can be added to `desktopTabs` without changing the controller, IPC, or window creation code:

```jsonc
{
  "id": "web-agent",
  "type": "web",
  "title": "Web agent",
  "label": "Web",
  "url": "https://example.com/agent",
  "partition": "persist:desktop-tab-web-agent",
  "localServer": true,
  "localAgent": "web-agent",
},
{
  "id": "local-agent",
  "type": "local",
  "title": "Local agent",
  "label": "Local",
  "html": "sigma-agents/7777.html",
  "devHtml": "index.html",
  "localAgent": "local-agent",
  "storageKeys": {
    "sessionID": "opencode.local-agent.session.id",
    "sessionDirectory": "opencode.local-agent.session.directory",
    "promptDraft": "opencode.local-agent.prompt.draft"
  },
  "welcomeText": "Welcome",
  "suggestedQuestions": ["How can you help?"],
}
```

These are examples only; the corresponding server agent must also exist. Reusing a renderer requires that renderer to support the requested agent through its initialization data.

`storageKeys` configures the 7777-style renderer's localStorage entries for its current session ID, session directory, and composer draft. When supplied, all three values must be nonempty strings. Give independent agents different keys even when they share the same HTML bundle. The values are sent unchanged through both bundled-renderer initialization and the external-site preload; other renderers may choose whether to use them.

The existing 7777 tab uses `opencode.7777.session.id`, `opencode.7777.session.directory`, and `opencode.7777.prompt.draft`, preserving saved data. Older configurations without `storageKeys` and standalone 7777 deployments retain those defaults. Changing a key selects a different storage entry; it does not migrate or delete the previous entry. Model and UI preferences and accepted-prompt history remain separate from these three keys.

Each local tab uses `ELECTRON_<TAB_ID>_RENDERER_URL` for its optional development server. The ID is uppercased and non-alphanumeric characters become underscores: `local-agent` uses `ELECTRON_LOCAL_AGENT_RENDERER_URL`. Set `devServerEnv` to a different environment variable name to share a server or override this convention. For example, a tab reusing 7777 can set `"devServerEnv": "ELECTRON_7777_RENDERER_URL"`. An unset or blank variable selects bundled HTML; local tabs never inherit the host's primary development server or another tab's server implicitly. `devHtml` is the entry path relative to the selected development server.

For an unrelated renderer that cannot join the shared SigmaAgents build, add its build and packaged asset mapping to `desktop-extension.json` alongside the existing entries:

```json
{
  "builds": { "../my-renderer": "build" },
  "assets": { "my-renderer": "../my-renderer/dist" }
}
```

Paths are relative to this extension checkout; each `builds` value names that project's package script. Point the tab's `html` at `my-renderer/index.html`. A second agent that reuses an existing bundle needs only its tab configuration, with no additional build entry. Web tabs need no renderer build or packaged asset entry.

The `nexus-ui` tab loads `sigma-agents/nexus-ui.html` in the persistent `persist:desktop-tab-nexus-ui` partition. With the `nexus_runtime` flag enabled, open **SigmaAgents settings → OpenCode Nexus runtime** to pair the managed OpenCode service and save an origin-bound Human member token. The tab uses OpenCode’s authenticated service connection to discover the paired agent, runner, workspace and model. [Nexus setup and verification](../nexus-ui/README.md).

Pairing and disconnecting update the Nexus sidebar button in every window. An explicit `skipDisplay: true` keeps the button hidden.

The distribution's `7777` and `cybros-bi` tabs use the `7777` checkout on `main`, including its ECharts display.
The `plm-meeting` tab retains its own branch's meeting UI. The tab configuration loads `sigma-agents/7777.html`
and `sigma-agents/plm-meeting.html`. Both entries compile together with the desktop renderer, so their shared
libraries and assets have one packaged copy. Cybros BI has independent session and draft storage keys and
loads `agents/cybros-bi.md`, which owns the `cybros-mcp` skill previously assigned to XiaoTian.
Release the updated `thape-config` with the executable so the tabs match the packaged entries.
Each checkout can still build its standalone `dist/index.html` independently.
Use `ELECTRON_7777_RENDERER_URL=http://localhost:4777/` and
`ELECTRON_PLM_MEETING_RENDERER_URL=http://localhost:4778/` for independent hot reload. Agent identity and
session/draft keys are still supplied separately for each tab.

## Adding another Sigma agent

If the new agent can reuse an existing UI, add a `desktopTabs` entry in
`packages/desktop-electron/resources/thape-config/sigmaagents.jsonc` that loads `sigma-agents/7777.html` (or the meeting UI).
Give it a unique `id`, `localAgent`, and all three `storageKeys`; add its server profile under `thape-config/agents/`.
No renderer checkout, shared build entry, or extra asset copy is needed for this case.

For an agent with a different UI branch:

1. Create a sibling checkout such as `packages/my-agent`, give its package a unique workspace name, and run
   `bun install` from the workspace root. It must provide the shared builder's expected `index.html`,
   `src/entry.tsx`, `public/`, and `public/oc-theme-preload.js` layout. Keep its standalone `dist/` independent.
2. Add its directory name to the `renderers` list in `packages/desktop-tab/renderer.vite.ts`, for example
   `["7777", "plm-meeting", "my-agent"]`. The directory name becomes `sigma-agents/my-agent.html`. The shared build
   resolves `@/` imports against their source checkout and compiles all entries with desktop so dependencies can be shared.
   It uses the host Vite plugins; integrate any extra plugin or worker requirements into the extension's renderer config rather than
   assuming the new checkout's own Vite config will be loaded.
3. Keep the `rendererConfig` manifest entry.
   Do not add `my-agent/dist` as another packaged directory. All compiled chunks, fonts, images, workers, and WASM
   belong in the common `assets/` output. The host supplies the common public files; namespace
   agent-specific public files. New public files need an appropriate manifest mapping into the desktop renderer,
   or should be imported from source so Vite emits them into `assets/`. The host already supplies the common favicons.
4. Add the tab to `thape-config/sigmaagents.jsonc` with `"type": "local"`, `"html": "sigma-agents/my-agent.html"`,
   `"devHtml": "index.html"`, a unique `id`/`localAgent`, and unique session, directory, and draft storage keys.
   Add `thape-config/agents/my-agent.md`. For hot reload, use the new checkout's own port and
   `ELECTRON_MY_AGENT_RENDERER_URL` (or configure `devServerEnv`).
5. Extend the shared-build fixture coverage for the new entry and check its branch-specific UI and lazy imports.
   Run the new renderer's tests/typecheck, the shared-build tests, and the desktop build with this extension exported.
   Verify every `sigma-agents/*.html` page loads from the packaged app, including Office previews, fonts, and workers
   used by that agent. The host build rejects same-path assets with different contents rather than overwriting them.
6. Release the renderer branches, desktop-tab manifest, desktop changes, and updated `thape-config` together.
   Ensure build machines have every listed checkout before running the normal desktop build and packaging commands.

`bun run build` from `packages/desktop-electron` compiles the shared renderer graph whenever this extension is selected.
The sibling checkouts' `build:shared` scripts remain available for agent-only iteration, but their `dist-shared`
output is no longer packaged by this extension.

## Compatibility

Existing `OPENCODE_CONFIG_DIR/sigmaagents.jsonc` files work unchanged. Each `desktopTabs` entry retains `id`, `title`, `label`, `skipDisplay`, `releaseWhenLostFocus`, `systemControlColor`, `html`, `devHtml`, `url`, `partition`, `localServer`, `localNexus`, `localAgent`, `welcomeText`, and `suggestedQuestions`. The hidden `opencode` tab remains available to settings and sign-in actions. Views are created lazily, retained by default, released when configured, and closed when their window closes.

Back, forward, reload, and recent URL history operate on the active content. The base desktop owns these generic commands so native menus work with or without the extension. Configured origins and the exact THAPE SSO origin remain embedded; other navigation and popups open externally. Local-network and clipboard permissions stay limited to registered `localServer` views at their configured origins, including when multiple windows share a partition.

The primary renderer and browser embeds share a plain Electron `View` container. Embeds are siblings above the renderer: children of a `WebContentsView` sit beneath its own page. The container follows the primary tab's bounds and visibility.

External pages retain `window.api.awaitInitialization()` and `window.api.getCybrosCurrentUser()`. Initialization preserves site metadata and SSO data; the local service password is supplied only to tabs configured with `localServer: true`. Calls are checked against the registered top-level web contents and the configured origin. Bundled 7777 renderers retain the `AppGetCybrosCurrentUser` RPC name through a small compatibility forwarder in the host. The implementation and network request live here.

Cookie snapshots migrate from the previous encrypted electron-store file and all new snapshots use host SQLite. Tab URL namespaces retain their names; desktop's existing legacy-state migration imports them. The saved `.thape-sso-bearer-api-key` file and its precedence over environment values are retained because SSO initialization happens before the host storage service starts. Successful sign-in still offers exit, which stops the background service before quitting; rejected credentials clear the saved key and restore the sign-in action. Reconnecting a service stream does not rewrite service CORS or restart the service.

## Repository and release workflow

OpenCode tracks this checkout as a submodule. Commit extension changes here, then update the submodule pointer in OpenCode. Publish the extension commit before publishing the parent pointer. Commit host API changes and its workspace lockfile in OpenCode. Keep API 1 backward compatible or introduce a new version deliberately. The host rejects unsupported runtime and manifest versions before loading windows.

Tests cover configuration, view lifetimes, site policy, SSO behavior, and actual sandboxed Electron IPC with temporary profiles and local fixture sites. The Electron smoke test never uses the installed desktop profile or the live background service. Its rejected-sender and rejected-origin log messages are expected assertions. Live THAPE account authentication and Windows/Linux native window behavior still need release QA.

## SigmaAgents settings

The **Image generation model** section lists connected image models and variants. Saving writes
`experimental.image_generate.model` to the standard user JSONC through the existing config API;
**Use distribution default** removes that override. The page shows configuration precedence,
unavailable choices, and retryable errors, preserves unsaved edits during refreshes, and follows
model/configuration events. It does not generate images or expose credentials. Ship the matching
OpenCode, desktop-tab and thape-config revisions together.

The **Nexus** section uses Electron safeStorage to encrypt the Human member token for the paired origin. The renderer receives connection status and the main-process bridge uses the token for Nexus requests. Disconnect revokes the service credential and removes the saved token.

The sidebar gear opens OpenCode Settings on the General page, just like the native Settings command.
Choose **SigmaAgents settings** in the settings navigation, or use settings search to jump to its
image model, search provider, web fetch, proxy, or Nexus controls.

The build-time renderer extension contributes a GUI `SettingsPage` through the host's optional
`DesktopRendererExtension.plugins` hook. It uses the upstream GUI plugin lifecycle, translations,
and the app's theme and font roles. It remains bundled with the desktop distribution; no server
plugin configuration or installation is needed. Release this extension with a host that supports
bundled renderer plugins. The base desktop remains unchanged when the extension is absent.

Search, web fetch, and other settings use the typed GUI plugin IPC contract. The host authorizes calls
from each window's registered primary renderer at a trusted renderer URL and validates payloads against
the plugin's schemas. Main uses the existing `websearch.providers`, `config.get`, and
`experimental.config.update` APIs and returns provider metadata and settings values with their configuration
sources. Each setting has a dedicated operation with a fixed payload.

Search choices patch `websearch.provider` in the standard user's `opencode.jsonc` (normally
`~/.config/opencode/opencode.jsonc`), preserving comments and unrelated fields. They do not write
installation resources or a separate desktop preference store. Kimi remains the distribution
default until the user chooses another provider. Project and managed configuration may override
the user preference; the page shows the effective provider and its source for the global location.
It does not infer the current project from an embedded agent's local state.

The search provider list reuses `WebSearch.Provider`. A named provider's request failure reports that
provider's error. The explicit `random` search mode retains its quota-based provider rotation.

**Web fetch provider** saves an independent `experimental.webfetch.provider` preference. Direct
fetches the original URL and is the default. Selecting Kimi or Exa sends Markdown requests to
that service, including requests that omit the format. Explicit text and HTML requests use Direct.
The page shows the effective provider and its configuration source. Hosted fetch errors identify
the selected provider. Manage credentials in OpenCode settings. Opening and saving preferences
only reads or updates configuration and provider metadata.
Release the host, server, and extension changes together; a server without the expanded config
patch and `target=user` support shows a retryable settings error.

Network proxy settings use the optional host API 1 `proxy` capability and are stored in the desktop
host's SQLite database. **Default** retains environment proxy variables (or system settings for
Electron when those variables are absent). **Manual** uses one `http://` or `https://` proxy for
desktop requests and the managed local server, including HTTPS destinations through HTTP CONNECT.
**Direct** disables inherited proxies. Proxy authentication and SOCKS5 input are not supported.
The optional bypass list accepts comma-separated hosts, IP addresses, and domain suffixes such as
`.example.com`. Localhost, `127.0.0.1`, and `::1` always bypass the proxy.

Save does not change active connections. Restart now, or a later quit and reopen, applies the saved
configuration and replaces the managed local server once, requesting terminal handoff. This can
interrupt active work. Reconnecting an event stream does not restart the service. Remote servers
and independently launched CLI processes do not read this desktop preference; child tools inherit
the service's proxy environment and honor it according to their own proxy support. The proxy form
works while the service is unavailable and preserves unsaved input when focus returns. Older hosts
without the capability show an unavailable message while keeping search settings usable.

The host prepares each Electron session before its first navigation through `prepareNetwork`.
Extensions must await this callback before loading external views. Proxy get, save, and restart
use the same GUI plugin IPC authorization as search settings. Run `bun run test:electron --proxy`
for the focused proxy fixture without native screenshot or image-saving checks. Chinese terminology
was cross-checked against
[Firefox connection settings](https://github.com/mozilla-l10n/firefox-l10n/blob/main/zh-CN/browser/browser/preferences/connection.ftl)
and [VS Code](https://github.com/microsoft/vscode-loc/blob/main/i18n/vscode-language-pack-zh-hans/translations/main.i18n.json);
HTTP, HTTPS, URL, and SOCKS5 remain protocol names.

The Electron fixture builds the real desktop renderer and preloads from the host's production
Electron Vite configuration instead of compiling each preload entry with Bun. Shared imports must remain inline because the Electron sandbox
cannot load sibling CommonJS chunks. On macOS, the fixture creates a native hidden-titlebar window,
checks its traffic-light position against the sidebar inset, and clicks the real settings and help
controls. Bundled pages use the production `oc://renderer` loader. The fixture asserts SigmaAgents
content inside the original OpenCode settings surface,
including reopening from OpenCode and web tabs, rather than only recording a menu command.
It uses temporary profiles, fixture-owned native state, and the shared local API harness throughout.
Set `DESKTOP_TAB_SCREENSHOTS` to an output directory to retain settings screenshots.

Locale selection is owned by the host language context. The Electron fixture’s real language-picker
coverage now protects English/Chinese settings copy; the standalone locale-parser test was removed
with the isolated settings page. Existing English and Chinese copy is preserved.
