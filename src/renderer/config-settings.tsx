import { usePlugin } from "@opencode/plugin/gui"
import { Button } from "@opencode/ui/button"
import type { JSX, ParentProps } from "solid-js"
import type { settingsMessages } from "../shared/settings-copy"
import type definition from "../shared/plugin"

export function ConfigSettingsSection(
  props: ParentProps<{
    prefix?: "fetch" | "image"
    effectiveTitle: "searchEffective" | "imageEffective"
    effective: JSX.Element
    configuration?: { file: string; source: string | null }
    status: keyof typeof settingsMessages.en | ""
    note?: JSX.Element
    saveDisabled: boolean
    retryDisabled: boolean
    save(): void
    retry(): void
  }>,
) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const id = (name: string) => (props.prefix ? `${props.prefix}-${name}` : name)

  return (
    <ui.SettingsSection
      footer={
        <div class="sigma-settings-footer">
          <div class="sigma-settings-controls">
            <Button id={id("save")} variant="submit" disabled={props.saveDisabled} onClick={() => props.save()}>
              {ctx.t("searchSave")}
            </Button>
            <Button id={id("retry")} disabled={props.retryDisabled} onClick={() => props.retry()}>
              {ctx.t("retry")}
            </Button>
          </div>
          <p id={id("status")} role="status" aria-live="polite">
            {props.status && ctx.t(props.status)}
          </p>
          {props.note}
        </div>
      }
    >
      {props.children}
      <ui.SettingsRow title={ctx.t(props.effectiveTitle)}>
        <span id={id("effective")} class="sigma-settings-value">
          {props.effective}
        </span>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchFile")}>
        <code id={id("file")} class="sigma-settings-value">
          {props.configuration?.file}
        </code>
      </ui.SettingsRow>
      <ui.SettingsRow title={ctx.t("searchSource")}>
        <code id={id("source")} class="sigma-settings-value">
          {props.configuration?.source ?? "—"}
        </code>
      </ui.SettingsRow>
    </ui.SettingsSection>
  )
}
