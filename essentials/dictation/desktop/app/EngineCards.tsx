import React from "react";
import { useTranslation } from "react-i18next";
import { Cloud, Lock } from "lucide-react";
import type { EngineChoice } from "@/bindings";
import { Radio } from "@/components/ui/Radio";
import { useOpenbase } from "./store";

const ICONS = { openbase: Cloud, local: Lock } as const;
const CHOICES: EngineChoice[] = ["openbase", "local"];

/** Why speech cannot go through OpenBase.one right now, as a string key. */
export const useCloudBlock = (): string | null => {
  const { state, checked } = useOpenbase();
  if (!checked || !state || state.cloud) return null;
  if (!state.signedIn) return "openbase.engine.blocked.signedOut";
  return state.app === "offline" ? "openbase.engine.blocked.offline" : "openbase.engine.blocked.workspace";
};

interface EngineCardsProps {
  value: EngineChoice | null;
  onChange: (engine: EngineChoice) => void;
  /** The size of the model that would be downloaded, when known. */
  modelSize?: string;
  disabled?: boolean;
  /** Settings show the short text, the first start all of it. */
  compact?: boolean;
}

/** Where speech becomes text. Nothing is chosen for the person: what leaves the computer is theirs to decide. */
export const EngineCards: React.FC<EngineCardsProps> = ({ value, onChange, modelSize, disabled = false, compact = false }) => {
  const { t } = useTranslation();
  const block = useCloudBlock();
  return (
    <div role="radiogroup" aria-label={t("openbase.engine.label")} className="grid w-full grid-cols-2 gap-[12px] text-start">
      {CHOICES.map((engine) => {
        const Icon = ICONS[engine];
        const picked = value === engine;
        const blocked = engine === "openbase" && block !== null;
        const points = ["one", "two", "three"].map((point) =>
          engine === "local" && point === "three"
            ? modelSize
              ? t("openbase.engine.local.size", { size: modelSize })
              : t("openbase.engine.local.three")
            : t(`openbase.engine.${engine}.${point}`),
        );
        return (
          <button
            key={engine}
            type="button"
            role="radio"
            aria-checked={picked}
            // A blocked choice that is already set stays visible as the current one.
            disabled={disabled || blocked}
            onClick={() => onChange(engine)}
            className={`flex cursor-pointer flex-col rounded-card border-[1.5px] bg-background text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-logo-primary disabled:cursor-not-allowed ${
              compact ? "gap-[6px] p-[12px]" : "gap-[12px] p-[18px]"
            } ${picked ? "border-plum-pick" : "border-line-strong enabled:hover:border-ink-3"}`}
          >
            <span className="flex w-full items-center gap-[10px]">
              <Icon size={compact ? 18 : 22} strokeWidth={2} aria-hidden="true" className={`shrink-0 ${blocked ? "text-ink-3" : "text-plum"}`} />
              <span className={`min-w-0 flex-1 font-semibold ${blocked ? "text-ink-3" : "text-text"} ${compact ? "text-sm" : "text-row leading-[1.25]"}`}>
                {t(`openbase.engine.${engine}.${compact ? "name" : "title"}`)}
              </span>
              <Radio checked={picked} />
            </span>
            {blocked ? (
              <span className="text-small leading-[1.45] text-warning">{t(block)}</span>
            ) : compact ? (
              <span className="text-xs leading-[1.45] text-ink-2">{t(`openbase.engine.${engine}.short`)}</span>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-[8px] p-0 text-small leading-[1.45] text-ink-2">
                {points.map((point) => (
                  <li key={point} className="flex gap-[8px]">
                    <span aria-hidden="true" className="mt-[7px] size-[4px] shrink-0 rounded-full bg-ink-3" />
                    {point}
                  </li>
                ))}
              </ul>
            )}
          </button>
        );
      })}
    </div>
  );
};
