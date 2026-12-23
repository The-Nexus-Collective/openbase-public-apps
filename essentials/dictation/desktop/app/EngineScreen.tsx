import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import type { EngineChoice } from "@/bindings";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { OnboardingShell, ScreenHeader, ScreenMain } from "@/components/onboarding/OnboardingShell";
import { EngineCards, useCloudBlock } from "./EngineCards";
import { useOpenbase } from "./store";

interface EngineScreenProps {
  progress: { index: number; count: number };
  modelSize?: string;
  /** Debug preview: writes nothing. */
  preview: boolean;
  onBack: () => void;
  onChosen: (engine: EngineChoice) => void;
}

/** First start: where speech becomes text. No default, so Continue waits for a choice. */
export const EngineScreen: React.FC<EngineScreenProps> = ({ progress, modelSize, preview, onBack, onChosen }) => {
  const { t } = useTranslation();
  const { state, busy, checked, failed, setEngine, setCleanup } = useOpenbase();
  const block = useCloudBlock();
  const [picked, setPicked] = useState<EngineChoice | null>(state?.engine ?? null);
  const choice = picked === "openbase" && block ? null : picked;

  const confirm = async () => {
    if (!choice) return;
    if (preview || (await setEngine(choice))) onChosen(choice);
  };

  return (
    <OnboardingShell
      progress={progress}
      onBack={onBack}
      hint={failed ? t("openbase.failed") : t("openbase.engine.hint")}
      hintTone={failed ? "warning" : "quiet"}
      primary={
        <Button variant="primary" size="lg" disabled={!choice || busy || !checked} onClick={() => void confirm()}>
          {t("onboarding.shell.continue")}
        </Button>
      }
    >
      <ScreenMain header={<ScreenHeader title={t("openbase.engine.title")} sub={t("openbase.engine.subtitle")} />}>
        <EngineCards value={choice} onChange={setPicked} modelSize={modelSize} />
        {state?.app === "ready" && (
          <div className="mt-[16px] flex w-full items-center gap-[16px] px-[4px] text-start">
            <span className="min-w-0 flex-1">
              <span id="openbase-cleanup" className="block text-body font-medium text-text">
                {t("openbase.text.cleanup")}
              </span>
              <span className="block text-small leading-[1.45] text-ink-2">{t("openbase.text.cleanupHint")}</span>
            </span>
            <Switch checked={state.cleanup} onChange={(on) => !preview && void setCleanup(on)} disabled={busy} ariaLabelledBy="openbase-cleanup" />
          </div>
        )}
      </ScreenMain>
    </OnboardingShell>
  );
};
