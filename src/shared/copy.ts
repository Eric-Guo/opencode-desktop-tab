// English source copy retained from the fork. Business UI copy belongs to this package.
const en = {
  sigmaSettings: "SigmaAgents settings",
  searchTitle: "Search provider",
  searchDescription:
    "Choose the global search provider. Project and managed configuration can override this preference.",
  searchCredentialNote:
    "Manage search credentials in OpenCode settings. Kimi search may fall back to Exa when a request fails.",
  searchSave: "Save",
  searchSaved: "Saved. New searches use this preference unless another configuration overrides it.",
  searchOverridden: "Saved, but another configuration currently overrides this preference.",
  searchLoading: "Loading search settings…",
  searchSaving: "Saving search settings…",
  searchFailed: "Could not load or save search settings. Check the service and your user configuration, then retry.",
  searchEmpty: "No supported search providers are registered.",
  searchFile: "User configuration",
  searchSource: "Effective configuration",
  searchEffective: "Current provider",
  retry: "Retry",
  openCodeSettings: "OpenCode settings",
  closeSettings: "Close settings",
  proxyTitle: "Network proxy",
  proxyDescription:
    "Use one HTTP or HTTPS proxy for desktop and local server requests. Localhost connections always bypass the proxy.",
  proxyMode: "Proxy mode",
  proxyDefault: "Default (environment / system)",
  proxyManual: "Manual",
  proxyDirect: "Direct (no proxy)",
  proxyUrl: "Proxy URL",
  proxyUrlHint: "Use http:// or https:// without a username, password, path, or query. SOCKS5 is not supported here.",
  proxyUrlPlaceholder: "http://127.0.0.1:7890",
  proxyBypass: "Bypass proxy for",
  proxyBypassHint: "Separate host names, IP addresses, or domain suffixes with commas.",
  proxyBypassPlaceholder: ".example.com, internal.example.com",
  proxySave: "Save proxy settings",
  proxyRestart: "Restart now",
  proxyRestartNote:
    "Changes take effect after restart. Restarting also restarts the local server and may interrupt active work.",
  proxyLoading: "Loading proxy settings…",
  proxySaving: "Saving proxy settings…",
  proxySaved: "Proxy settings saved.",
  proxyPending: "Saved. Restart to apply these proxy settings.",
  proxyInvalid:
    "Enter a valid HTTP or HTTPS proxy URL without credentials, a path, query, or fragment, and check the bypass list.",
  proxyFailed: "Could not load or save proxy settings. Retry to continue.",
  proxyUnavailable: "Proxy settings require a newer desktop host.",
  proxyRestarting: "Restarting…",
}

const zh = {
  sigmaSettings: "SigmaAgents 设置",
  searchTitle: "搜索服务提供商",
  searchDescription: "选择全局搜索服务提供商。项目配置和托管配置可以覆盖此偏好设置。",
  searchCredentialNote: "请在 OpenCode 设置中管理搜索凭据。Kimi 搜索请求失败时可能会回退到 Exa。",
  searchSave: "保存",
  searchSaved: "已保存。新的搜索将使用此偏好设置，除非其他配置将其覆盖。",
  searchOverridden: "已保存，但目前有其他配置覆盖了此偏好设置。",
  searchLoading: "正在加载搜索设置…",
  searchSaving: "正在保存搜索设置…",
  searchFailed: "无法加载或保存搜索设置。请检查服务和用户配置，然后重试。",
  searchEmpty: "尚未注册支持的搜索服务提供商。",
  searchFile: "用户配置",
  searchSource: "生效配置",
  searchEffective: "当前提供商",
  retry: "重试",
  openCodeSettings: "OpenCode 设置",
  closeSettings: "关闭设置",
  proxyTitle: "网络代理",
  proxyDescription: "为桌面应用和本地服务器请求使用同一个 HTTP 或 HTTPS 代理。本地主机连接始终不使用代理。",
  proxyMode: "代理模式",
  proxyDefault: "默认（环境变量 / 系统）",
  proxyManual: "手动",
  proxyDirect: "直接连接（不使用代理）",
  proxyUrl: "代理 URL",
  proxyUrlHint: "请使用 http:// 或 https://，不要包含用户名、密码、路径或查询参数。此处不支持 SOCKS5。",
  proxyUrlPlaceholder: "http://127.0.0.1:7890",
  proxyBypass: "不使用代理的地址",
  proxyBypassHint: "用逗号分隔主机名、IP 地址或域名后缀。",
  proxyBypassPlaceholder: ".example.com, internal.example.com",
  proxySave: "保存代理设置",
  proxyRestart: "立即重启",
  proxyRestartNote: "更改将在重启后生效。重启也会重启本地服务器，可能中断正在进行的工作。",
  proxyLoading: "正在加载代理设置…",
  proxySaving: "正在保存代理设置…",
  proxySaved: "代理设置已保存。",
  proxyPending: "已保存。请重启以应用这些代理设置。",
  proxyInvalid: "请输入有效的 HTTP 或 HTTPS 代理 URL，不要包含凭据、路径、查询参数或片段，并检查不使用代理的地址列表。",
  proxyFailed: "无法加载或保存代理设置。请重试。",
  proxyUnavailable: "代理设置需要更新版本的桌面应用。",
  proxyRestarting: "正在重启…",
} satisfies Record<keyof typeof en, string>

export const copy = {
  pageNavigation: "Page navigation",
  back: "Back",
  reload: "Refresh page",
  forward: "Forward",
  tabs: "Tabs",
  navigation: "Navigation",
  signIn: "THAPE sign in",
  login: "Login",
  help: "Help",
  settings: "Settings",
  debug: "Debug",
  ...en,
}

export function settingsCopy(locale: string) {
  return locale === "zh" ? zh : en
}

export function settingsLocale(raw: string | null, languages: readonly string[]) {
  // Read the host's existing preference; the isolated settings panel has no language storage of its own.
  try {
    const stored: unknown = raw ? JSON.parse(raw) : null
    if (stored && typeof stored === "object" && "locale" in stored && typeof stored.locale === "string")
      return stored.locale === "zh" ? "zh" : "en"
  } catch {
    // A missing or unreadable preference follows the app's system-language detection.
  }

  return languages
    .find((language) => /^(en|zh)/i.test(language))
    ?.toLowerCase()
    .startsWith("zh")
    ? "zh"
    : "en"
}
