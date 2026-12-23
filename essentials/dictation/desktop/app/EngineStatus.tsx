import React from "react";
import { useTranslation } from "react-i18next";
import { useCloudBlock } from "./EngineCards";
import { useEngine } from "./store";

/** The footer names what turns speech into text: OpenBase.one, or upstream's model menu. */
export const EngineStatus: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useTranslation();
  const engine = useEngine();
  const block = useCloudBlock();
  if (engine !== "openbase") return <>{children}</>;
  return (
    <span className="flex items-center gap-2" title={block ? t(block) : undefined}>
      <span aria-hidden="true" className={`size-2 rounded-full ${block ? "bg-warning" : "bg-moss"}`} />
      {t("openbase.engine.openbase.name")}
    </span>
  );
};
