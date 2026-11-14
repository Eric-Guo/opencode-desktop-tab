import { usePlugin } from "@opencode/plugin/gui"
import type definition from "../shared/plugin"
import SearchSettingsSection from "./search-settings"
import ImageSettingsSection from "./image-settings"
import ProxySettingsSection from "./proxy-settings"
import NativeNexusSettings from "./nexus-native"

export default function SigmaSettings() {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui

  return (
    <div class="sigma-settings">
      <ui.SettingsLayout title={ctx.t("sigmaSettings")}>
        <SearchSettingsSection />
        <ImageSettingsSection />
        <ProxySettingsSection />
        <NativeNexusSettings />
      </ui.SettingsLayout>
    </div>
  )
}
