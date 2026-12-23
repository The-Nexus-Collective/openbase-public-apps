# shellcheck shell=bash
# OpenDictate's own screens in Handy's frontend: the edits that hook desktop/app/ (copied to
# src/openbase/) into upstream's React code, its colours, marks, tray images and texts.
# sync.sh sources this before `finish`; it uses $here, $dir and `edit` from there.
# Perl substitutions intentionally use single quotes so $1 reaches Perl unexpanded.
# shellcheck disable=SC2016,SC2154

ui="$dir/src"

# 1. Start: read the OpenBase.one state before the first render.
edit "$ui/main.tsx" 1 's/(import App from "\.\/App";\n)/$1import { startOpenbase } from ".\/openbase";\n/'
edit "$ui/main.tsx" 1 's/(useNoticeStore\.getState\(\)\.initialize\(\);\n)/$1startOpenbase();\n/'

# 2. First start: account and engine before the permissions; the model only for this computer.
store="$ui/components/onboarding/onboardingStore.ts"
edit "$store" 1 's/  \| "welcome"\n/  | "welcome"\n  | "account"\n  | "engine"\n/'
edit "$store" 1 's/(STEP_ORDER: OnboardingStep\[\] = \[\n  "welcome",\n)/$1  "account",\n  "engine",\n/'
flow="$ui/components/onboarding/OnboardingFlow.tsx"
edit "$flow" 1 's/(import "\.\/screenTransitions\.css";\n)/import {\n  AccountScreen,\n  EngineScreen,\n  recommended,\n  useEngine,\n} from "@\/openbase";\nimport { formatModelSize } from "@\/lib\/utils\/format";\n$1/'
edit "$flow" 1 's/(  const permissions = usePermissions\(preview\);\n)/$1  const engine = useEngine();\n/'
edit "$flow" 1 's/  const steps = STEP_ORDER\.filter\(\n    \(s\) => s !== "permissions" \|\| permissions\.needed \|\| store\.welcomeBack,\n  \);\n/  const stepsFor = (chosen: typeof engine) =>\n    STEP_ORDER.filter(\n      (s) =>\n        (s !== "permissions" || permissions.needed || store.welcomeBack) &&\n        (s !== "model" || chosen !== "openbase"),\n    );\n  const steps = stepsFor(engine);\n/'
edit "$flow" 1 's/const modelReady = downloadNow\.state === "ready";/const modelReady = engine === "openbase" || downloadNow.state === "ready";/'
edit "$flow" 1 's/    case "permissions":\n/    case "account":\n      return (\n        <AccountScreen progress={progress} onBack={back} onContinue={onward} \/>\n      );\n    case "engine":\n      return (\n        <EngineScreen\n          progress={progress}\n          modelSize={modelSize}\n          preview={preview}\n          onBack={store.returnTo ? () => go(store.returnTo!) : back}\n          onChosen={(chosen) => {\n            if (store.returnTo)\n              return chosen === "local" && !store.downloadId\n                ? go("model")\n                : onward();\n            const following = stepsFor(chosen);\n            go(following[following.indexOf("engine") + 1]);\n          }}\n        \/>\n      );\n$&/'
edit "$flow" 1 's/(  const saveLanguages = \(\) => \{\n)/  const suggestion = recommended(store.languages, models.offered);\n  const suggestedMb = suggestion \&\& models.infoFor(suggestion)?.size_mb;\n  const modelSize = suggestedMb ? formatModelSize(suggestedMb) : undefined;\n\n$1/'
edit "$flow" 1 's/onChangeModel=\{\(\) => go\("model"\)\}/onChangeModel={() => go(engine === "openbase" ? "engine" : "model")}/'
edit "$flow" 1 's/onEdit=\{\(to\) => store\.set\(\{ step: to, returnTo: "done" \}\)\}/onEdit={(to) =>\n            store.set({\n              step: to === "model" \&\& engine === "openbase" ? "engine" : to,\n              returnTo: "done",\n            })\n          }/'

# 3. Try it: OpenBase.one has no model to name and no faster one to offer.
try="$ui/components/onboarding/screens/TryIt.tsx"
edit "$try" 1 's/(import type \{ CatalogModel \} from "\@\/lib\/models\/catalog";\n)/$1import { useEngine } from "\@\/openbase";\n/'
edit "$try" 1 's/  const name = model\?\.name \?\? "";/  const cloud = useEngine() === "openbase";\n  const name = cloud ? "OpenBase.one" : (model?.name ?? "");/'
edit "$try" 1 's/\{e\.slowWait != null && \(/{!cloud \&\& e.slowWait != null \&\& (/'

# 4. Models: the three OpenDictate offers, and one recommendation among them.
catalog_ts="$ui/lib/models/catalog.ts"
edit "$catalog_ts" 1 's/(import type \{ GradeLetter \} from "\@\/components\/shared\/GradeChip";\n)/$1import { isOffered, recommended } from "\@\/openbase\/models";\n/'
edit "$catalog_ts" 1 's/\(m\) => m\.role === "asr",/(m) => m.role === "asr" \&\& isOffered(m),/'
edit "$catalog_ts" 1 's/\n\/\/ A model the package gives several roles.*?\] as const;\n//s'
edit "$catalog_ts" 1 's/\/\*\* The package\x27s picks for these languages.*?ROLE_ORDER\.indexOf\(b\.role\)\);\n/\/** One pick for these languages, among the models `offered`. *\/\nexport const picksFor = (\n  languages: string[],\n  offered: (model: CatalogModel) => boolean,\n): ModelPick[] => {\n  const model = recommended(languages, CURATED_ASR.filter(offered));\n  return model ? [{ model, role: "pick" }] : [];\n};\n/s'
edit "$catalog_ts" 1 's/const ROLE_ORDER: PickRole\[\] = \["pick", "faster", "accurate"\];\n//'

# 5. Settings: the engine, the text and the workspace on the first page; the footer names the engine.
general="$ui/components/settings/general/GeneralSettings.tsx"
edit "$general" 1 's/import \{ ModelSettingsCard \} from "\.\/ModelSettingsCard";\n/import { OpenbaseSettings } from "\@\/openbase";\n/'
edit "$general" 1 's/GeneralSettings: React\.FC = \(\) => \{/GeneralSettings: React.FC<{ onOpenModels?: () => void }> = ({\n  onOpenModels,\n}) => {/'
edit "$general" 1 's/<ModelSettingsCard \/>/<OpenbaseSettings onOpenModels={onOpenModels} \/>/'
edit "$ui/App.tsx" 1 's/import \{ DebugSettings, ModelsSettings \} from "\.\/components\/settings";/import {\n  DebugSettings,\n  GeneralSettings,\n  ModelsSettings,\n} from ".\/components\/settings";/'
edit "$ui/App.tsx" 1 's/(  if \(section === "debug"\) \{\n)/  if (section === "general") {\n    return <GeneralSettings onOpenModels={() => onSectionChange("models")} \/>;\n  }\n$1/'
footer="$ui/components/footer/Footer.tsx"
edit "$footer" 1 's/(import ModelSelector from "\.\.\/model-selector";\n)/$1import { EngineStatus } from "\@\/openbase";\n/'
edit "$footer" 1 's/<ModelSelector \/>/<EngineStatus>\n            <ModelSelector \/>\n          <\/EngineStatus>/'
about="$ui/components/settings/about/AboutSettings.tsx"
edit "$about" 1 's/(import \{ AppLanguageSelector \} from "\.\.\/AppLanguageSelector";\n)/$1import { useOpenbase } from "\@\/openbase";\n/'
edit "$about" 1 's/(export const AboutSettings: React\.FC = \(\) => \{\n)/$1  \/\/ Signed in, the language is the account\x27s.\n  const signedIn = useOpenbase((s) => s.state?.signedIn ?? false);\n/'
edit "$about" 1 's/<AppLanguageSelector descriptionMode="tooltip" grouped=\{true\} \/>/{!signedIn \&\& (\n          <AppLanguageSelector descriptionMode="tooltip" grouped={true} \/>\n        )}/'
edit "$ui/components/ui/Slider.tsx" 1 's/flex-grow h-2 rounded-lg appearance-none/flex-grow h-2 rounded-lg appearance-none accent-background-ui/'

# The history belongs to the account: on a switch the rows go before the other account's come, since both count from 1.
history="$ui/components/settings/history/HistorySettings.tsx"
edit "$history" 1 's/(          prev\.map\(\(e\) => \(e\.id === payload\.entry\.id \? payload\.entry : e\)\),\n        \);\n)(      \}\n      \/\/ "deleted")/$1      } else if (payload.action === "reloaded") {\n        generationRef.current += 1;\n        useTranscriptionJobsStore.setState({ jobs: {} });\n        setEntries([]);\n        void loadPage();\n$2/'
edit "$history" 1 's/(  const loadingRef = useRef\(false\);\n)/$1  \/\/ Counts account switches: a page asked for before one is not shown after it.\n  const generationRef = useRef(0);\n/'
edit "$history" 1 's/(    loadingRef\.current = true;\n)/$1    const generation = generationRef.current;\n/'
edit "$history" 1 's/      if \(result\.status === "ok"\) \{\n        const \{ entries: newEntries/      if (generation === generationRef.current \&\& result.status === "ok") {\n        const { entries: newEntries/'
edit "$history" 1 's/(      unlisten\.then\(\(fn\) => fn\(\)\);\n    \};\n  \}, \[)(\]\);\n\n  const toggleSaved)/$1loadPage$2/'

# 6. Marks: OpenDictate's in place of Handy's hand, glove and lettering.
sidebar="$ui/components/Sidebar.tsx"
edit "$sidebar" 1 's/import HandyTextLogo from "\.\/icons\/HandyTextLogo";\nimport HandyHand from "\.\/icons\/HandyHand";\n/import { Mark, Wordmark } from "\@\/openbase";\n/'
edit "$sidebar" 1 's/icon: HandyHand,/icon: Mark,/'
edit "$sidebar" 1 's/<HandyTextLogo width=\{120\} className="m-4" \/>/<Wordmark className="m-4" \/>/'
welcome="$ui/components/onboarding/screens/Welcome.tsx"
edit "$welcome" 1 's/import \{ Mascot \} from "\.\.\/\.\.\/shared\/Mascot";\n//'
edit "$welcome" 1 's/import HandyTextLogo from "\.\.\/\.\.\/icons\/HandyTextLogo";/import { Wordmark } from "\@\/openbase";/'
edit "$welcome" 1 's/<div className="mb-\[10px\] inline-flex items-end gap-\[8px\] leading-none">\n.*?<\/div>/<Wordmark iconSize={40} className="mb-[14px] text-[20px]" \/>/s'
edit "$welcome" 1 's/\/\/ The mascot waves on the first visit only\.\nlet waved = false;\n\n//'
edit "$welcome" 1 's/  const \[wave\] = useState\(\(\) => !waved\);\n//'
edit "$welcome" 1 's/    waved = true;\n//'
edit "$welcome" 1 's/import React, \{ useEffect, useState \} from "react";/import React, { useEffect } from "react";/'
mascot="$ui/components/shared/Mascot.tsx"
edit "$mascot" 1 's/import HandyMascot from "\.\.\/icons\/HandyMascot";/import { AppIcon } from "\@\/openbase\/Brand";/'
edit "$mascot" 1 's/<HandyMascot className="[^"]*" \/>/<AppIcon size={size * 0.8} className="absolute start-[5%] top-[10%]" \/>/'
edit "$mascot" 1 's/Handy\x27s mascot glove, optionally animated\./OpenDictate\x27s tile where Handy shows its glove, optionally animated./'
cp "$here/app/TrayIcon.tsx" "$ui/components/icons/TrayIcon.tsx"
rm -f "$ui/openbase/TrayIcon.tsx" "$ui/components/icons/HandyTextLogo.tsx" "$ui/components/icons/HandyMascot.tsx" \
  "$ui/components/icons/HandyHand.tsx" "$ui/components/FileDropOverlay.tsx"
[ ! -d "$dir/src-tauri/resources" ] || cp "$here"/brand/tray/*.png "$dir/src-tauri/resources/"

# 7. Colours: OpenDictate's teal in place of Handy's pink.
theme="$ui/styles/theme.css"
edit "$theme" 1 's/--light-color-logo-primary: #faa2ca;/--light-color-logo-primary: #5eead4;/'
edit "$theme" 1 's/--dark-color-logo-primary: #f28cbb;/--dark-color-logo-primary: #2dd4bf;/'
edit "$theme" 1 's/--light-color-logo-stroke: #382731;/--light-color-logo-stroke: #134e4a;/'
edit "$theme" 1 's/--color-background-ui: #da5893;/--color-background-ui: #0f766e;/'
edit "$theme" 1 's/#c7b9ef 55%/#a5d8ff 45%/'
edit "$theme" 1 's/#e9e1f3 60%/#dff3f1 60%/'
edit "$theme" 1 's/#7c68c0 38%/#2b6cb0 34%/'
edit "$theme" 2 's/#1b1719/#141b1b/'
edit "$theme" 2 's/#1f1a1e/#172020/'
edit "$theme" 1 's/#fbcfe3 0%/#adf3e8 0%/'
edit "$theme" 1 's/#ded7f4 0%/#d4ebfd 0%/'
edit "$theme" 1 's/#f0ebf6;/#eaf6f5;/'
edit "$theme" 1 's/#533543 0%/#1b4b46 0%/'
edit "$theme" 1 's/#403658 0%/#1c374e 0%/'
edit "$theme" 1 's/rgba\(218, 88, 147, 0\.16\)/rgba(15, 118, 110, 0.16)/'
edit "$theme" 1 's/rgba\(242, 140, 187, 0\.2\)/rgba(45, 212, 191, 0.2)/'
edit "$theme" 1 's/rgba\(56, 39, 49, 0\.6\)/rgba(19, 78, 74, 0.6)/'
edit "$theme" 1 's/rgba\(56, 39, 49, 0\.22\)/rgba(19, 78, 74, 0.22)/'

# 8. Texts: ours beside upstream's, and over the few that speak of Handy's glove.
"${PYTHON:-python3}" - "$here/app/strings" "$ui/i18n/locales" <<'PY'
import json, os, sys

ours, theirs = sys.argv[1:]


def merge(into, texts):
    for key, value in texts.items():
        if isinstance(value, dict):
            merge(into.setdefault(key, {}), value)
        else:
            into[key] = value


for name in sorted(os.listdir(ours)):
    path = os.path.join(theirs, name.removesuffix(".json"), "translation.json")
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    with open(os.path.join(ours, name), encoding="utf-8") as fh:
        merge(data, json.load(fh))
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
PY
rm -rf "$ui/openbase/strings"
