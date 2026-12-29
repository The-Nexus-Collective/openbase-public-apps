#!/usr/bin/env bash
# OpenBuild's sources: OpenCode at the release openbase.app.ts pins (upstream.repo, upstream.tag)
# with the edits below, and the bridge (desktop/host) in a Cargo workspace beside the desktop SDK.
# Each edit must match exactly as often as expected, so an upstream change that moves an anchor
# stops the sync instead of building something half-edited.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir] [work-dir]
#   (defaults: desktop/.upstream and desktop/.work; OPENBUILD_SYNC_REUSE=1 resets an existing
#   checkout without deleting its installed dependencies)
#
# What the edits do (ADR 0081):
# - OpenCode's desktop app (Electron) becomes OpenBuild: its own name, app id and folders, so
#   nothing of an OpenCode the person installed themselves (its service, providers, keys,
#   sessions) meets OpenBuild's.
# - The built-in plugin `openbase` (desktop/plugin) starts the bridge and lists the person's
#   workspaces as the app's servers. The app's own local server stays, locked and unlisted.
# - The model, the agent and the providers are OpenBuild's, so their pickers and settings pages
#   go; pairing, updates, SSH and WSL are OpenBase.one's or nobody's. The terminal, the files, the
#   changes and the sources show only in the technical view (desktop/plugin/view.ts).
#
# To update OpenCode: set the new tag in openbase.app.ts, run this, fix the anchors that moved,
# run desktop/build.sh, try the program, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
app_dir="$(cd "$here/.." && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
work="${2:-$here/.work}"
# shellcheck source=/dev/null
source "$desktop/upstream.sh"

repo="$(sed -n "s/^ *repo: '\(.*\)',$/\1/p" "$app_dir/openbase.app.ts")"
tag="$(sed -n "s/^ *tag: '\(.*\)',$/\1/p" "$app_dir/openbase.app.ts")"
[ -n "$repo" ] && [ -n "$tag" ] || { echo "openbase.app.ts names no upstream repo and tag" >&2; exit 1; }
if [ "${OPENBUILD_SYNC_REUSE:-}" = 1 ] && [ -d "$dir/.git" ]; then
  git -C "$dir" "${lf[@]}" checkout -q -f "$tag"
  git -C "$dir" clean -q -fd
else
  checkout "$dir" "$repo" "$tag"
fi

plugins="$dir/packages/gui-plugins"
copy "$here/plugin" "$plugins/src/openbase"
edit "$plugins/package.json" 1 's/("\.\/debug\/options": "\.\/src\/debug\/options\.ts")/$1,\n    ".\/openbase\/view": ".\/src\/openbase\/view.ts",\n    ".\/openbase\/store": ".\/src\/openbase\/store.ts",\n    ".\/openbase\/browser-gate": ".\/src\/openbase\/browser-gate.ts"/'

# Main: the bridge starts with the app; the main sides of the built-ins OpenBuild never shows stay off. Their ids stay
# listed, so they stay reserved.
main="$plugins/src/main.ts"
edit "$main" 1 's/^(import goal from "\.\/goal"\n)/$1import openbase from ".\/openbase"\n/m'
edit "$main" 1 's/^  debug: \{ \.\.\.debug, mainEntry: \(\) => import\("\.\/debug\/main"\) \},\n/  debug,\n/m'
edit "$main" 1 's/^  pairing: \{ \.\.\.pairing, mainEntry: \(\) => import\("\.\/pairing\/main"\) \},\n/  pairing,\n/m'
edit "$main" 1 's/^  updater: \{ \.\.\.updater, mainEntry: \(\) => import\("\.\/updater\/main"\) \},\n/  updater,\n/m'
edit "$main" 1 's/^  ssh: \{ \.\.\.ssh, mainEntry: \(\) => import\("\.\/ssh\/main"\) \},\n/  ssh,\n/m'
edit "$main" 1 's/^  wsl: \{ \.\.\.wsl, mainEntry: \(\) => import\("\.\/wsl\/main"\) \},\n/  wsl,\n/m'
edit "$main" 1 's/^  goal,\n\}\)/  goal,\n  openbase: { ...openbase, mainEntry: () => import(".\/openbase\/main") },\n})/m'

renderer="$plugins/src/renderer.ts"
edit "$renderer" 1 's/^(import goalRenderer from "\.\/goal\/renderer"\n)/$1import openbase from ".\/openbase"\nimport openbaseRenderer from ".\/openbase\/renderer"\n/m'
edit "$renderer" 1 's/^(  goal: \{ \.\.\.goal, windowEntry: eager\(goalRenderer\) \},\n)\}\)/$1  openbase: { ...openbase, windowEntry: eager(openbaseRenderer) },\n})/m'

ui="$dir/packages/app"
builtins="$ui/src/runtime/plugin/builtins.ts"
edit "$builtins" 1 's/^import \{ builtins \} from "\@opencode\/gui-plugins\/renderer"\n/import { builtins as upstream } from "\@opencode\/gui-plugins\/renderer"\nimport { OPENBUILD_NEVER, OPENBUILD_TECHNICAL, openBuildTechnical } from "\@opencode\/gui-plugins\/openbase\/view"\n/m'
edit "$builtins" 1 's/^export \{ builtins \}\n/export const builtins = upstream.filter(\n  (entry) => !OPENBUILD_NEVER.has(entry.id) \&\& (openBuildTechnical() || !OPENBUILD_TECHNICAL.has(entry.id)),\n)\n/m'

# OpenBuild's window (desktop/app): nothing without the OpenBase.one sign-in; then the workspaces in a rail, the
# current workspace's chats beside it, and the workspace's start with its apps and websites instead of OpenCode's projects,
# sessions and tabs.
copy "$here/app" "$ui/src/openbuild"
cp "$here/brand/hicolor/256x256/apps/openbuild.png" "$ui/src/openbuild/mark.png"
printf 'export const OPENCODE_TAG = "%s"\n' "$tag" >"$ui/src/openbuild/upstream.ts"
routes="$ui/src/shell/routes/routes.tsx"
edit "$routes" 1 's/^import \{ Home \} from "\@\/home\/route"\n/import { OpenBuildHome as Home } from "\@\/openbuild\/home"\nimport { OpenBuildProvider } from "\@\/openbuild\/context"\n/m'
edit "$routes" 1 's/import\("\@\/servers\/connect\/screen"\)\.then\(\(module\) => \(\{ default: module\.ConnectServerScreen \}\)\)/import("\@\/openbuild\/gate").then((module) => ({ default: module.OpenBuildGate }))/'
edit "$routes" 1 's/fallback=\{<ConnectServerScreen url=\{signedOut\(\)\?\.http\.url\} \/>\}/fallback={<ConnectServerScreen \/>}/'
edit "$routes" 1 's/<Shell>\{props\.children\}<\/Shell>/<OpenBuildProvider>\n                <Shell>{props.children}<\/Shell>\n              <\/OpenBuildProvider>/'
mainshell="$ui/src/shell/shell.tsx"
edit "$mainshell" 1 's/^import \{ Titlebar \} from "\@\/shell\/titlebar\/titlebar"\n/import { OpenBuildTitlebar } from "\@\/openbuild\/titlebar"\nimport { OpenBuildSidebar } from "\@\/openbuild\/sidebar"\nimport { OpenBuildBuilds } from "\@\/openbuild\/builds"\nimport { OpenBuildPreviewRecover } from "\@\/openbuild\/preview-recover"\n/m'
edit "$mainshell" 1 's/const verticalTabs = \(\) => preferences\.appearance\.tabLayout\(\) !== "horizontal" && !mobile\(\)/const verticalTabs = () => false as boolean/'
edit "$mainshell" 1 's/<Titlebar verticalTabs=\{verticalTabs\(\) \? \{ mount: state\.tabsMount \} : undefined\} \/>/<OpenBuildTitlebar \/>/'
edit "$mainshell" 1 's/^(        \{\/\* Size containment collapses percentage-height descendants in WebKit\. \*\/\}\n)/        <OpenBuildSidebar \/>\n$1/m'
edit "$mainshell" 1 's/^(        <CollapsedSidebarToggle \/>\n)/        <OpenBuildBuilds \/>\n        <OpenBuildPreviewRecover \/>\n$1/m'
# OpenCode's tips advertise its browser extension and other apps.
edit "$mainshell" 1 's/^import \{ createTipToasts \} from "\@\/tips\/model"\n//m'
edit "$mainshell" 1 's/^  createTipToasts\(\)\n//m'

# OpenBuild website preview uses the agent browser (URL bar + viewport), driven from openbase/browser-gate.
browser_model="$plugins/src/browser/model.ts"
edit "$browser_model" 1 's/^import \{ batch, createRoot, createSignal, getOwner, onCleanup, untrack \} from "solid-js"\n/import { batch, createEffect, createRoot, createSignal, getOwner, onCleanup, untrack } from "solid-js"\nimport { noteOpenBuildPreviewCheck, onOpenBuildSiteBrowser, openBuildSiteBrowserRequest, previewPageLocked, setOpenBuildPreviewBlocked } from "\@opencode\/gui-plugins\/openbase\/browser-gate"\n/m'
# Insert after openURL is defined (available + open helpers exist by then).
edit "$browser_model" 1 's/const openURL = \(session: Session, url: string\) => command\(session, \{ type: "tabs\.open", url \}\)\n/const openURL = (session: Session, url: string) => command(session, { type: "tabs.open", url })\n\n  \/\/ OpenBuild: keep the website preview in this chat'"'"'s existing browser tab.\n  const [siteBrowserTick, setSiteBrowserTick] = createSignal(0)\n  const sitePreviewShown = new Map<string, { url: string; fresh: boolean; tabID?: string }>()\n  const sitePreviewOrigin = (href: string) => {\n    try {\n      return new URL(href).origin\n    } catch {\n      return ""\n    }\n  }\n  const sitePreviewKey = (href: string) => {\n    try {\n      const url = new URL(href)\n      url.searchParams.delete("ob_preview")\n      url.searchParams.delete("openbase_preview")\n      url.searchParams.delete("openbase_build")\n      return url.href\n    } catch {\n      return href\n    }\n  }\n  const sitePreviewPart = (href: string) => {\n    try {\n      const url = new URL(href)\n      return url.pathname === "\/app-review" || url.searchParams.has("ob_preview") || \/^try-[0-9a-f]{32}\\.\/.test(url.hostname)\n    } catch {\n      return false\n    }\n  }\n  const sitePreviewQuery = (href: string) => {\n    try {\n      const url = new URL(href)\n      return (url.searchParams.get("openbase_preview") ?? "") + " " + (url.searchParams.get("ob_preview") ?? "") + " " + (url.searchParams.get("openbase_build") ?? "")\n    } catch {\n      return ""\n    }\n  }\n  onCleanup(onOpenBuildSiteBrowser(() => setSiteBrowserTick((n) => n + 1)))\n  createEffect(() => {\n    siteBrowserTick()\n    const req = openBuildSiteBrowserRequest()\n    const current = sessions.current()\n    if (!current || !available(current)) return\n    if (!req.show) {\n      setOpenBuildPreviewBlocked(false)\n      if (layout.side.opened(current)) layout.side.toggle(current)\n      return\n    }\n    if (!req.url) {\n      if (!layout.side.opened(current)) layout.side.toggle(current)\n      return\n    }\n    const send = (action: Browser.Action) => dispatch({ type: "session.command", sessionKey: current.key, action, focusAddress: false })\n    dispatch({ type: "session.wake", sessionKey: current.key, takes: true })\n    if (!sessionAttached(machine(), current.key)) return\n    if (!layout.side.opened(current)) layout.side.toggle(current)\n    const browser = sessionBrowser(machine(), current.key)\n    const tabs = browser?.tabs ?? []\n    const want = sitePreviewKey(req.url)\n    const origin = sitePreviewOrigin(req.url)\n    const same = tabs.filter((tab) => sitePreviewKey(tab.url) === want)\n    \/\/ The parts of a test environment have an address each, and every new environment brings new ones. They take turns\n    \/\/ in one tab, also with a website'"'"'s own preview, which comes to the front only when another page is asked for, so a\n    \/\/ tab the person opened stays.\n    const shown = sitePreviewShown.get(current.key)\n    const previous = shown?.url\n    const asked = previous !== req.url\n    const turned = !!shown && shown.fresh !== !!req.fresh\n    const mine = req.fresh ? tabs.filter((tab) => sitePreviewPart(tab.url)) : []\n    const keep = tabs.find((tab) => tab.id === shown?.tabID) ?? mine.find((tab) => tab.id === browser?.focusedTabID) ?? mine[0] ?? same.find((tab) => tab.id === browser?.focusedTabID) ?? same[0] ?? tabs.find((tab) => tab.id === browser?.focusedTabID && sitePreviewOrigin(tab.url) === origin) ?? tabs.find((tab) => sitePreviewOrigin(tab.url) === origin)\n    for (const tab of same) {\n      if (keep && tab.id !== keep.id) send({ type: "tabs.close", tabID: tab.id })\n    }\n    if (!keep) {\n      const blank = tabs.find((tab) => tab.url === "about:blank")\n      sitePreviewShown.set(current.key, { url: req.url, fresh: !!req.fresh })\n      if (blank) send({ type: "navigate", tabID: blank.id, url: req.url })\n      else send({ type: "tabs.open", url: req.url })\n      return\n    }\n    if (!req.fresh && keep.id !== browser?.focusedTabID) send({ type: "tabs.focus", tabID: keep.id })\n    if ((req.fresh || turned) && asked) {\n      for (const tab of mine) if (tab.id !== keep.id && !same.includes(tab)) send({ type: "tabs.close", tabID: tab.id })\n      if (keep.id !== browser?.focusedTabID) send({ type: "tabs.focus", tabID: keep.id })\n      layout.open(key(keep.id), current, { tab: "select" })\n    }\n    sitePreviewShown.set(current.key, { url: req.url, fresh: !!req.fresh, tabID: keep.id })\n    const moved = !!previous && (sitePreviewKey(previous) !== want || sitePreviewQuery(previous) !== sitePreviewQuery(req.url))\n    const stale = !previous && (req.fresh ? sitePreviewKey(keep.url) !== want : sitePreviewKey(keep.url) === want && sitePreviewQuery(keep.url) !== sitePreviewQuery(req.url))\n    if (moved || stale) send({ type: "navigate", tabID: keep.id, url: req.url })\n    if (!keep.loading) {\n      const locked = previewPageLocked(keep)\n      setOpenBuildPreviewBlocked(locked)\n      noteOpenBuildPreviewCheck()\n      if (locked && sitePreviewQuery(keep.url) !== sitePreviewQuery(req.url)) send({ type: "navigate", tabID: keep.id, url: req.url })\n    }\n  })\n/'

# A preview 401 has no HTML title. Name that page so the preview can open it again with a fresh link.
browser_chromium="$plugins/src/browser/chromium.ts"
edit "$browser_chromium" 1 's/  const pageTitle = \(address = state\(\)\.url\) => \{/  let previewStatus = 0\n  const pageTitle = (address = state().url) => {\n    if (previewStatus === 401) return "This preview opens through a preview link from the app that holds it."/'
edit "$browser_chromium" 1 's/  contents\.on\("did-navigate", \(_event, url, status\) =>\n    dispatch\(\{ type: "navigation\.committed", url: displayURL\(url\), status, title: pageTitle\(displayURL\(url\)\) \}\),\n  \)/  contents.on("did-navigate", (_event, url, status) => {\n    previewStatus = status\n    dispatch({ type: "navigation.committed", url: displayURL(url), status, title: pageTitle(displayURL(url)) })\n  })/'

# Device frames for website preview in packaged OpenBuild (not only local\/dev).
viewport_avail="$plugins/src/browser/viewport-toolbar-machine.ts"
edit "$viewport_avail" 1 's/export function viewportToolbarAvailable\(channel: App\["channel"\]\) \{\n  return channel === "local" \|\| channel === "dev"\n\}/export function viewportToolbarAvailable(_channel: App["channel"]) {\n  return true\n}/'

header="$ui/src/session/header/session-header-actions.tsx"
edit "$header" 1 's/^(import \{ useSessionLayout \} from "\@\/session\/session-layout"\n)/$1import { openBuildTechnical } from "\@opencode\/gui-plugins\/openbase\/view"\n/m'
edit "$header" 1 's/reviewVisible: true,/reviewVisible: openBuildTechnical(),/'

# Dictation edits the same draft as typing, preserving mentions and attachments. A build still needs Send.
editor="$ui/src/composer/editor/editor.tsx"
interaction="$ui/src/composer/editor/interaction.ts"
edit "$interaction" 1 's/^(import )/import { spaced } from "\@\/openbuild\/dictation"\n$1/'
edit "$interaction" 1 's/^(  const draft = createComposerEditorActions\(input\.store\)\n)/$1  const [dictating, setDictating] = createSignal(false)\n/m'
edit "$interaction" 1 's/^    canSubmit\(\) \{\n/    setDictating,\n    dictationScope: () => draft.state,\n    insertDictation(text: string) {\n      const value = draft.state.prompt.map((part) => ("content" in part ? part.content : "")).join("")\n      draft.addText(spaced(text, value, draft.state.cursor ?? value.length))\n      dispatch(DRAFT_EDITED)\n      restoreFocus()\n    },\n    canSubmit() {\n      if (dictating()) return false\n/m'
edit "$interaction" 1 's/^(    submit\(options\?.*\) \{\n)/$1      if (dictating()) return\n/m'
edit "$editor" 1 's/^(import )/import { Microphone } from "\@\/openbuild\/microphone"\n$1/'
edit "$editor" 1 's/^(              <ComposerEditorSubmitButton\n)/              <Show when={mode() === "normal" \&\& !props.disabled \&\& !props.readOnly \&\& !view.draftOnly \&\& historyHeight() === undefined}>\n                <Microphone scope={props.controller.dictationScope()} busy={props.controller.setDictating} insert={props.controller.insertDictation} \/>\n              <\/Show>\n$1/m'

# Attached files go beside the workspace's apps, where the agent may read them (desktop/app/uploads.ts).
destination="$ui/src/composer/attachments/destination.ts"
edit "$destination" 1 's/^(import )/import { uploadFolder } from "\@\/openbuild\/uploads"\n$1/'
edit "$destination" 1 's/path: `\$\{info\.paths\.tmp\}\/uploads\/\$\{uuid\(\)\}/path: `\${uploadFolder(server.key) ?? `\${info.paths.tmp}\/uploads`}\/\${uuid()}/'

# One agent, one model: both are OpenBuild's.
edit "$ui/src/composer/model.ts" 1 's/agents\.visible && agents\.options\.length > 0/false as boolean \&\& agents.visible/'
edit "$ui/src/composer/editor/editor.tsx" 1 's/<Show when=\{props\.modelControlsVisible \?\? true\}>/<Show when={false}>/'

shell="$ui/src/settings/shell.tsx"
edit "$shell" 1 's/^  \{ value: "providers", icon: pageIcons\.providers, label: "settings\.providers\.title" \},\n//m'
edit "$shell" 1 's/^  \{ value: "models", icon: pageIcons\.models, label: "settings\.models\.title" \},\n//m'
edit "$shell" 2 's/^  \{ value: "extensions", icon: pageIcons\.extensions, label: "settings\.tab\.extensions" \},\n//m'
# Projects, workspaces and servers are the workspace's apps in OpenBuild's sidebar; the layout is OpenBuild's own.
edit "$shell" 1 's/^(    \]\.filter\(\(group\) => group\.items\.length > 0\),\n)/    ]\n      .map((group) => ({\n        ...group,\n        items: group.items.filter((item) => !["projects", "workspaces", "servers", "experimental"].includes(item.value)),\n      }))\n      .filter((group) => group.items.length > 0),\n/m'
# The browser's own page (imports, extensions, site data) is for the technical view; the agent's browser works without it.
edit "$shell" 1 's/^(import )/import { openBuildTechnical } from "\@opencode\/gui-plugins\/openbase\/view"\n$1/'
edit "$shell" 1 's/\.filter\(\(item\) => include\(item\.value\)\)/.filter((item) => include(item.value) \&\& (item.value.id !== "browser" || openBuildTechnical()))/'
# About is OpenBuild's: what it is and whose, then OpenCode with its license, trademark and notices.
edit "$shell" 1 's/^import \{ SettingsAbout \} from "\.\/about\/about"\n/import { OpenBuildAbout as SettingsAbout } from "\@\/openbuild\/about"\n/m'
edit "$ui/src/settings/general/general.tsx" 1 's/<Show when=\{!settings\.general\.newNavigation\(\)\}>\n(\s*)<InterfaceModeSetting \/>/<Show when={false as boolean}>\n$1<InterfaceModeSetting \/>/'
# Preferences: OpenBuild's own first; what tunes the agent, the timeline or OpenCode's service only in the technical view.
general="$ui/src/settings/general/general.tsx"
edit "$general" 1 's/^(import )/import { openBuildTechnical } from "\@opencode\/gui-plugins\/openbase\/view"\n$1/'
edit "$general" 1 's/^( *)(<SettingsRow\n *title=\{language\.t\("settings\.general\.row\.sharedSidePanel\.title"\)\}\n(?:.*\n)*?)( *<LanguageSetting \/>\n)/$1<Show when={openBuildTechnical()}>\n$1$2$1<\/Show>\n$3/m'
edit "$general" 1 's/^( *)(<WorkspaceDestinationSetting \/>\n(?:.*\n)*?)( *<Show when=\{desktop\(\)\}>\n)/$1<Show when={openBuildTechnical()}>\n$1$2$1<\/Show>\n\n$3/m'
edit "$general" 1 's/^( *)(<SettingsRow\n *title=\{language\.t\("settings\.general\.row\.keepServiceRunning\.title"\)\}\n(?:.*\n)*?\1<\/SettingsRow>\n)/$1<Show when={false as boolean}>\n$1$2$1<\/Show>\n/m'
edit "$general" 1 's/^( *)(<ExternalLink\n *data-action="settings-help-feedback"\n(?:.*\n)*?\1<\/ExternalLink>\n)/$1<Show when={false as boolean}>\n$1$2$1<\/Show>\n/m'
edit "$general" 1 's/^( *)(<section class="settings-section" aria-label=\{language\.t\("settings\.timeline\.title"\)\}>\n(?:.*\n)*?\1<\/section>\n)/$1<Show when={openBuildTechnical()}>\n$1$2$1<\/Show>\n/m'
edit "$general" 1 's/^\n        <PluginSettingsSections page="general" \/>\n//m'
edit "$general" 1 's/^(        <Show when=\{settings\.general\.newNavigation\(\)\}>\n)/        <PluginSettingsSections page="general" \/>\n$1/m'

# A new chat is headed by the app it changes; its folder is the app's, so there is no project or folder to pick.
draft="$ui/src/new-session/view.tsx"
edit "$draft" 1 's/^(import \{ NewSessionWordmark \} from "\.\/wordmark"\n)/$1import { OpenBuildDraftHeading, OpenBuildDraftHints } from "\@\/openbuild\/draft"\n/m'
edit "$draft" 1 's/^( *)(<NewSessionWordmark\n)/$1<OpenBuildDraftHeading \/>\n$1<Show when={false as boolean}>\n$1$2/m'
edit "$draft" 1 's/^(              play\n              sound=\{settings\.sounds\.interfaceEnabled\}\n            \/>\n)/$1            <\/Show>\n/m'
edit "$draft" 1 's/<Show when=\{props\.project\.selected\(\)\}>/<Show when={false as boolean \&\& props.project.selected()}>/'
edit "$draft" 1 's/^( *)<Show when=\{props\.project\.empty\(\)\}>/$1<OpenBuildDraftHints \/>\n$1<Show when={false as boolean \&\& props.project.empty()}>/m'
edit "$draft" 1 's/^( *)(<NewSessionTips selection=\{props\.composer\.model\.selection\} onDone=\{props\.composer\.restoreFocus\} \/>\n)/$1<Show when={false as boolean}>\n$1  $2$1<\/Show>\n/m'

# What the agent asks before it changes existing apps stands where OpenCode asks for permissions.
region="$ui/src/session/composer/session-composer-region.tsx"
edit "$region" 1 's/^(import )/import { OpenBuildChangeAsk } from "\@\/openbuild\/change-ask"\n$1/'
edit "$region" 1 's/^( *)(\{props\.above\}\n)/$1$2$1<OpenBuildChangeAsk \/>\n/m'

# The error page shows neither OpenCode's wordmark nor its Discord.
errors="$ui/src/shell/errors/error.tsx"
edit "$errors" 1 's/^( *)<Logo class="w-48 sm:w-58\.5 opacity-12 shrink-0" \/>\n/$1<Show when={false as boolean}>\n$1  <Logo class="w-48 sm:w-58.5 opacity-12 shrink-0" \/>\n$1<\/Show>\n/m'
edit "$errors" 1 's/^( *)(<div class="flex flex-wrap items-center justify-center gap-1">\n *\{language\.t\("error\.page\.report\.prefix"\)\}\n(?:.*\n)*? *<\/button>\n *<\/div>\n)/$1<Show when={false as boolean}>\n$1$2$1<\/Show>\n/m'

# OpenCode's strings name the program, in every language; in OpenBuild they name OpenBuild. Its services keep their names.
brand=()
for file in "$ui"/src/runtime/i18n/*.ts "$plugins"/src/*/i18n/*.ts; do
  case "$file" in *.test.ts | "$plugins"/src/openbase/*) ;; *) brand+=("$file") ;; esac
done
rename 's/\bOpenCode\b(?! (?:Console|Go|Free|Zen))/OpenBuild/' "${brand[@]}"

edit "$ui/index.html" 1 's/<title data-sm>OpenCode<\/title>/<title data-sm>OpenBuild<\/title>/'
edit "$ui/src/app.tsx" 1 's/<Title>OpenCode<\/Title>/<Title>OpenBuild<\/Title>/'
edit "$ui/src/session/route.tsx" 1 's/ · OpenCode`\}<\/Title>/ · OpenBuild`}<\/Title>/'
edit "$mainshell" 1 's/ · OpenCode`\}<\/Title>/ · OpenBuild`}<\/Title>/'

electron="$dir/packages/desktop"
# OpenBuild's name and app id; userData, the single-instance lock and the Windows AppUserModelID follow them.
identity="$electron/src/main/identity.ts"
edit "$identity" 3 's/"OpenCode Dev"/"OpenBuild Dev"/'
edit "$identity" 1 's/"OpenCode Beta"/"OpenBuild Beta"/'
edit "$identity" 1 's/prod: "OpenCode",/prod: "OpenBuild",/'
edit "$identity" 6 's/"ai\.opencode\.desktop/"one.openbase.openbuild/'

# OpenCode's folders are OpenBuild's own, and the app's own server offers no model, tool or plugin of its own.
configure="$electron/src/main/lifecycle/configure.ts"
edit "$configure" 1 's/^(  if \(customUserData\) \{\n    app\.setPath\("sessionData", path\.join\(customUserData, "session"\)\)\n  \}\n)/$1\n  if (app.isPackaged) {\n    const own = app.getPath("userData")\n    for (const [name, folder] of [\n      ["XDG_DATA_HOME", "data"],\n      ["XDG_CONFIG_HOME", "config"],\n      ["XDG_CACHE_HOME", "cache"],\n      ["XDG_STATE_HOME", "state"],\n    ] as const) {\n      process.env[name] = path.join(own, folder)\n      mkdirSync(path.join(own, folder), { recursive: true })\n    }\n    process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify({\n      policies: ["provider.use", "mcp.use", "plugin.use", "websearch.use", "integration.use"].map((action) => ({\n        action,\n        resource: "*",\n        effect: "deny",\n      })),\n      plugins: [],\n      share: "disabled",\n      update: "disable",\n    })\n    process.env.OPENCODE_DISABLE_PROJECT_CONFIG = "1"\n    process.env.OPENCODE_DISABLE_MODELS_FETCH = "1"\n    process.env.OPENCODE_DISABLE_AUTOUPDATE = "1"\n    process.env.OPENCODE_DISABLE_CLAUDE_CODE = "1"\n  }\n/m'

# The app lists the workspaces' servers only; its own local server builds nothing.
edit "$electron/src/renderer/desktop-app.tsx" 1 's/^      \.\.\.\(activeSidecar\(\) \? \[sidecarServer\] : \[\]\),\n/      ...(OPENBUILD_LOCAL_SERVER \&\& activeSidecar() ? [sidecarServer] : []),\n/m'
edit "$electron/src/renderer/desktop-app.tsx" 1 's/^(export function DesktopApp\(props)/const OPENBUILD_LOCAL_SERVER = false as boolean\n\n$1/m'

# The window's startup screens show OpenBuild's mark where OpenCode shows its logo and wordmark.
splash="$electron/src/renderer/startup/splash.tsx"
cp "$here/brand/hicolor/256x256/apps/openbuild.png" "$electron/src/renderer/startup/openbuild-mark.png"
edit "$splash" 1 's/^import \{ Splash \} from "\@opencode\/ui\/logo"\nimport \{ Wordmark \} from "\@opencode\/ui\/wordmark"\n/import mark from ".\/openbuild-mark.png"\n/m'
edit "$splash" 1 's/<Splash class="w-16 h-20 opacity-50 animate-pulse" \/>/<img src={mark} alt="" class="size-16 rounded-[16px] opacity-50 animate-pulse" \/>/'
edit "$splash" 1 's/^( *)<Wordmark\n(?:.*\n)*? *\/>\n/$1<img src={mark} alt="" class="mx-auto block size-[72px] rounded-[18px] opacity-50" \/>\n/m'
edit "$electron/src/renderer/index.html" 1 's/<title data-sm>OpenCode<\/title>/<title data-sm>OpenBuild<\/title>/'

cp "$here/electron-builder.openbuild.ts" "$electron/electron-builder.openbuild.ts"

finish "OpenBuild (OpenCode $tag)"

# The bridge builds against the SDK's crate, which the build machine has only as OPENBASE_DESKTOP_SDK.
mkdir -p "$work/crates"
copy "$desktop/crates/openbase-desktop" "$work/crates/openbase-desktop"
copy "$here/host" "$work/host"
cp "$here/Cargo.toml" "$here/Cargo.lock" "$here/rustfmt.toml" "$work/"
echo "OpenBuild's sources are in $dir and $work; desktop/build.sh builds the program"
