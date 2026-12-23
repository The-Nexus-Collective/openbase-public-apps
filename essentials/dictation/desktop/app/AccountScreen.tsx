import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Radio } from "@/components/ui/Radio";
import { OnboardingShell, ScreenHeader, ScreenMain } from "@/components/onboarding/OnboardingShell";
import { AppIcon } from "./Brand";
import { useOpenbase } from "./store";

interface AccountScreenProps {
  progress: { index: number; count: number };
  onBack: () => void;
  onContinue: () => void;
}

/** Sign-in through the launcher, then the workspace whose words, snippets and credit are used. */
export const AccountScreen: React.FC<AccountScreenProps> = ({ progress, onBack, onContinue }) => {
  const { t } = useTranslation();
  const { state, busy, checked, failed, signIn, chooseWorkspace } = useOpenbase();
  const signedIn = state?.signedIn ?? false;
  const workspaces = state?.workspaces ?? [];
  const missing = signedIn && checked && !busy && state?.workspace != null && state.app === "missing";

  return (
    <OnboardingShell
      progress={progress}
      onBack={onBack}
      hint={failed ? t("openbase.failed") : missing ? t("openbase.account.missing") : ""}
      hintTone={failed || missing ? "warning" : "quiet"}
      primary={
        signedIn ? (
          <Button variant="primary" size="lg" disabled={!state?.workspace || busy} onClick={onContinue}>
            {t("onboarding.shell.continue")}
          </Button>
        ) : null
      }
    >
      <ScreenMain
        header={
          <ScreenHeader
            title={signedIn ? t("openbase.account.workspaceTitle") : t("openbase.account.title")}
            sub={signedIn ? t("openbase.account.workspaceSubtitle") : t("openbase.account.subtitle")}
          />
        }
      >
        {signedIn ? (
          <div role="radiogroup" aria-label={t("openbase.account.workspace")} className="flex max-h-[300px] w-[420px] flex-col gap-[8px] overflow-y-auto p-[2px]">
            {workspaces.map((w) => {
              const picked = w.id === state?.workspace;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  disabled={busy}
                  onClick={() => !picked && void chooseWorkspace(w.id)}
                  className={`flex w-full shrink-0 cursor-pointer items-center gap-[12px] rounded-card border-[1.5px] bg-background px-[16px] py-[12px] text-start text-body font-medium text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-logo-primary ${
                    picked ? "border-plum-pick" : "border-line-strong hover:border-ink-3"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  <Radio checked={picked} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-[24px]">
            <AppIcon size={88} />
            <Button variant="primary" size="lg" disabled={busy || !state} onClick={() => void signIn()}>
              {busy && checked ? t("openbase.account.waiting") : t("openbase.account.signIn")}
            </Button>
          </div>
        )}
      </ScreenMain>
    </OnboardingShell>
  );
};
