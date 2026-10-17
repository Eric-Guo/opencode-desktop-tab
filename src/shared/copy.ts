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
