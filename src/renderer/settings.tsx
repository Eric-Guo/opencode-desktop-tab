import { usePlugin } from "@opencode/plugin/gui"
import type definition from "../shared/plugin"
import SearchSettingsSection from "./search-settings"
import FetchSettingsSection from "./fetch-settings"
import ImageSettingsSection from "./image-settings"
import ProxySettingsSection from "./proxy-settings"
import NativeNexusSettings from "./nexus-native"
import { createSettingsPage, SettingsPageContext } from "./settings-page"

export default function SigmaSettings() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const page = createSettingsPage()

  return (
    <SettingsPageContext.Provider value={page}>
      <div class="sigma-settings">
        <ui.SettingsLayout title={ctx.t("sigmaSettings")}>
          <SearchSettingsSection />
          <FetchSettingsSection />
          <ImageSettingsSection />
          <ProxySettingsSection />
          <NativeNexusSettings />
        </ui.SettingsLayout>
      </div>
    </SettingsPageContext.Provider>
  )
}
