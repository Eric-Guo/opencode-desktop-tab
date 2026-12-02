import { Command, SettingsPage, Style } from "@opencode/plugin/gui"
import type { Plugin } from "@opencode/plugin/gui"
import { lazy, Suspense } from "solid-js"
import type definition from "../shared/plugin"
import css from "./settings.css?inline"

const SigmaSettings = lazy(() => import("./settings"))

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  ctx.add(Style, css)
  ctx.add(Command, () => ({
    id: "settings",
    title: ctx.t("sigmaSettings"),
    run: () => ctx.layout.settings("sigmaagents"),
  }))
  ctx.add(SettingsPage, () => ({
    id: "sigmaagents",
    title: ctx.t("sigmaSettings"),
    icon: "settings-gear" as const,
    entries: [
      {
        id: "sigma-image",
        title: ctx.t("imageTitle"),
        description: ctx.t("imageDescription"),
        keywords: "image generation VIPAI Google Gemini GPT",
      },
      {
        id: "sigma-search",
        title: ctx.t("searchTitle"),
        description: ctx.t("searchDescription"),
        keywords: "Kimi Exa Tavily Firecrawl Parallel TinyFish",
      },
      {
        id: "sigma-fetch",
        title: ctx.t("fetchTitle"),
        description: ctx.t("fetchDescription"),
        keywords: "webfetch Direct Kimi Exa Markdown HTML",
      },
      {
        id: "sigma-proxy",
        title: ctx.t("proxyTitle"),
        description: ctx.t("proxyDescription"),
        keywords: "HTTP HTTPS proxy network",
      },
      {
        id: "sigma-nexus",
        title: ctx.t("nexusTitle"),
        description: ctx.t("nexusDescription"),
        keywords: "Nexus OpenCode pair workspace runner token",
      },
    ],
    render: () => (
      <Suspense>
        <SigmaSettings />
      </Suspense>
    ),
  }))
}

export default setup
