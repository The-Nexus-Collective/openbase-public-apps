import React from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ModelSettingsCard } from "@/components/settings/general/ModelSettingsCard";
import { Button } from "@/components/ui/Button";
import { Dropdown } from "@/components/ui/Dropdown";
import { SettingContainer } from "@/components/ui/SettingContainer";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { useModelStore } from "@/stores/modelStore";
import { EngineCards } from "./EngineCards";
import { useOpenbase } from "./store";

/** Where speech becomes text, what happens to the text, and whose workspace it is. */
export const OpenbaseSettings: React.FC<{ onOpenModels?: () => void }> = ({ onOpenModels }) => {
  const { t } = useTranslation();
  const { state, busy, checked, failed, signIn, chooseWorkspace, refresh, setEngine, setCleanup } = useOpenbase();
  const hasModel = useModelStore((s) => s.models.some((m) => m.id === s.currentModel && m.is_downloaded));
  if (!state) return null;
  const ready = state.app === "ready";
  const { appUrl } = state;

  const textNote = !state.signedIn
    ? t("openbase.text.signedOut")
    : state.app === "offline"
      ? t("openbase.text.offline")
      : t("openbase.account.missing");

  return (
    <>
      <SettingsGroup title={t("openbase.engine.label")}>
        <div className="p-4">
          <EngineCards compact value={state.engine} onChange={(engine) => void setEngine(engine)} disabled={busy} />
          {state.engine === "local" && !hasModel && (
            <div className="mt-3 flex items-center justify-between gap-4 rounded-lg bg-warning-wash px-3 py-2 text-sm">
              <span>{t("openbase.engine.noModel")}</span>
              <Button variant="warning" size="sm" className="shrink-0" onClick={onOpenModels}>
                {t("openbase.engine.chooseModel")}
              </Button>
            </div>
          )}
          {failed && <p className="mt-3 mb-0 text-sm text-warning">{t("openbase.failed")}</p>}
        </div>
      </SettingsGroup>
      {state.engine === "local" && <ModelSettingsCard />}
      <SettingsGroup title={t("openbase.text.title")}>
        <ToggleSwitch
          checked={ready && state.cleanup}
          onChange={(on) => void setCleanup(on)}
          disabled={!ready || busy}
          label={t("openbase.text.cleanup")}
          description={t("openbase.text.cleanupHint")}
          descriptionMode="inline"
          grouped
        />
        <SettingContainer title={t("openbase.text.words")} description={t("openbase.text.wordsHint")} descriptionMode="inline" grouped>
          <Button variant="secondary" disabled={!appUrl} onClick={() => appUrl && void openUrl(appUrl)}>
            {t("openbase.text.open")}
          </Button>
        </SettingContainer>
        {checked && !ready && (
          <div className="flex items-center justify-between gap-4 px-4 py-2 text-sm text-ink-2">
            <span>{textNote}</span>
            {state.signedIn && (
              <Button variant="secondary" size="sm" className="shrink-0" disabled={busy} onClick={() => void refresh()}>
                {t("openbase.retry")}
              </Button>
            )}
          </div>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("openbase.account.label")}>
        {state.signedIn ? (
          <SettingContainer
            title={t("openbase.account.workspace")}
            description={state.person ? t("openbase.account.signedInAs", { name: state.person.name }) : ""}
            descriptionMode="inline"
            grouped
          >
            <Dropdown
              options={state.workspaces.map((w) => ({ value: w.id, label: w.name }))}
              selectedValue={state.workspace}
              onSelect={(id) => id !== state.workspace && void chooseWorkspace(id)}
              placeholder={t("openbase.account.choose")}
              disabled={busy}
            />
          </SettingContainer>
        ) : (
          <SettingContainer title={t("openbase.account.signedOut")} description={t("openbase.account.subtitle")} descriptionMode="inline" grouped>
            <Button variant="primary" disabled={busy} onClick={() => void signIn()}>
              {t("openbase.account.signIn")}
            </Button>
          </SettingContainer>
        )}
      </SettingsGroup>
    </>
  );
};
