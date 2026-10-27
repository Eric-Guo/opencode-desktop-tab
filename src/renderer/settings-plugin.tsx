import { Command, SettingsPage } from "@opencode/plugin/gui"
import type { Plugin } from "@opencode/plugin/gui"
import SigmaSettings from "./settings"

const setup: Plugin.Setup = (ctx) => {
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
        id: "sigma-search",
        title: ctx.t("searchTitle"),
        description: ctx.t("searchDescription"),
        keywords: "Kimi Exa Tavily Firecrawl Parallel TinyFish",
      },
      {
        id: "sigma-proxy",
        title: ctx.t("proxyTitle"),
        description: ctx.t("proxyDescription"),
        keywords: "HTTP HTTPS proxy network",
      },
    ],
    render: () => <SigmaSettings />,
  }))
}

export default setup
