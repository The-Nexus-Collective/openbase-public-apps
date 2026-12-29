#!/usr/bin/env bash
# OpenBuild's sources: OpenCode at the release openbase.app.ts pins (upstream.repo, upstream.tag) with our plugin and
# the few edits a plugin cannot do, and the bridge (host/) in a Cargo workspace beside the desktop SDK.
#
#   OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/sync.sh [checkout-dir] [work-dir]
#   (defaults: desktop/.upstream and desktop/.work; OPENBUILD_SYNC_REUSE=1 resets an existing checkout and keeps its
#   build output, OPENBUILD_SYNC_BRIDGE_ONLY=1 makes the bridge's workspace alone)
#
# Each edit must match exactly as often as expected, so an upstream change that moves an anchor stops the sync instead
# of building something half-edited. README.md lists each one with the reason no plugin slot does it.
#
# To update OpenCode: set the new tag in openbase.app.ts, run this, fix the anchors that moved, pin the engine it wants
# (engine.mjs), run the tests in README.md, try the program, publish.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
desktop="$(cd "${OPENBASE_DESKTOP_SDK:?OPENBASE_DESKTOP_SDK names the OpenBase.one desktop SDK}" && pwd)"
dir="${1:-$here/.upstream}"
work="${2:-$here/.work}"
pinned() { perl -ne "print \$1 if /^ *$1: '(.*?)',/" "$here/../openbase.app.ts"; }
repo="$(pinned repo)" tag="$(pinned tag)"
[ -n "$repo" ] && [ -n "$tag" ] || { echo "openbase.app.ts names no upstream repo and tag" >&2; exit 1; }
# shellcheck source=/dev/null
source "$desktop/upstream.sh"

# ---- The bridge (host/) in a Cargo workspace beside the desktop SDK's crate.
mkdir -p "$work/crates"
cp "$here/Cargo.toml" "$here/Cargo.lock" "$here/rustfmt.toml" "$work/"
copy "$here/host" "$work/host"
copy "$desktop/crates/openbase-desktop" "$work/crates/openbase-desktop"
printf '%s' "${tag#v}" >"$work/host/src/opencode-version"
[ "${OPENBUILD_SYNC_BRIDGE_ONLY:-}" = 1 ] && exit 0

# ---- The program: OpenCode's sources, our plugin as one of its built-ins, and the edits below.
[ "${OPENBUILD_SYNC_REUSE:-}" = 1 ] || rm -rf "$dir"
checkout "$dir" "$repo" "$tag"
rust="$dir/packages/desktop"
src="$rust/apps/desktop/src"
copy "$here/plugin" "$rust/plugins/openbase"
# What only the checkout knows: OpenBuild's mark, and which OpenCode this is.
printf 'module.exports = { opencode: "%s", mark: "data:image/png;base64,%s" };\n' "${tag#v}" \
  "$(base64 <"$here/brand/hicolor/256x256/apps/openbuild.png" | tr -d '\n')" >"$rust/plugins/openbase/made.js"
cp "$here/source/openbuild.rs" "$src/openbuild.rs"
edit "$src/lib.rs" 1 's/^mod dialogs;\n/mod dialogs;\nmod openbuild;\n/m'

# 1. The sign-in before everything: instead of the shell, and before keys and commands.
edit "$src/shell/view/mod.rs" 1 's/^( *)None if s\.window\.is_settings\(\) => \{ clear_rendered_dock\(s\); settings_window::shell\(s, cx\) \}\n/$1None if crate::openbuild::signed_out(s) => { clear_rendered_dock(s); crate::openbuild::gate(p, cx) }\n$&/m'
edit "$src/shell/input/keys.rs" 1 's/^(fn on_key_inner\(s: &mut App, ev: &KeyEvent, tx: &mut Tx\) -> bool \{\n)/$1    if crate::openbuild::signed_out(s) {\n        return false;\n    }\n/m'
edit "$src/shell/commands/mod.rs" 1 's/^(    pub fn run_command\(&mut self, id: &str, tx: &mut Tx\) \{\n)/$1        if crate::openbuild::signed_out(self) {\n            return;\n        }\n/m'

# 2. The workspaces are the only servers: no server of the program's own, none added by address.
edit "$src/workspace/servers/registry.rs" 1 's/^(    let sources_ver = \(super::adapter::server_env\(\)\.server_sources_version\)\(\);\n)(    \(out, list_ver, sources_ver\)\n)/    out.retain(|e| matches!(&e.conn, ServerConn::Plugin { plugin, .. } if plugin == "openbase"));\n$1$2/m'
edit "$src/workspace/servers/mod.rs" 1 's/cli_flag\("--no-local-server"\)\n/true || $&/'

# 3. One model and one agent: no pickers in the composer, no command that opens or turns them.
edit "$src/shell/view/composer/toolbar.rs" 1 's/let agent = m\.agent\.as_deref\(\)\.and_then\(/let agent = m.agent.as_deref().filter(|_| crate::openbuild::PICKERS).and_then(/'
edit "$src/shell/view/composer/toolbar.rs" 1 's/^    if meta\.presets \{\n/    if !crate::openbuild::PICKERS {\n    } else if meta.presets {\n/m'
# Nor OpenCode's advice to connect a provider, which stands under a new chat while the models are loading.
edit "$src/shell/view/home/tip.rs" 1 's/^    any_connection\(s, dir\) == Some\(false\)/    crate::openbuild::PICKERS \&\& any_connection(s, dir) == Some(false)/m'
kernel="$rust/crates/opencode-kernel/src/commands.rs"
edit "$kernel" 1 's/^(    pub\(crate\) fn push_deferred\(&mut self, mut entry: CommandEntry<S>\) \{\n)/$1        if OPENBUILD_HIDDEN.contains(&entry.id) {\n            return;\n        }\n/m'
edit "$kernel" 1 's/^(    pub fn register\(&mut self, mut entry: CommandEntry<S>\) \{\n)/$1        if OPENBUILD_HIDDEN.contains(&entry.id) {\n            return;\n        }\n/m'
cat >>"$kernel" <<'RUST'

/// Commands for what OpenBuild decides itself: the model, the agent and the providers.
const OPENBUILD_HIDDEN: &[&str] = &[
    "agent.cycle", "agent.cycle.reverse", "model.choose", "model.speed.cycle", "model.speed.fast",
    "model.variant.cycle", "provider.connect", "mcp.toggle", "permissions.autoaccept",
];
RUST

# 4. Settings: no page about servers, providers, models, agents, extensions or experiments.
edit "$rust/features/settings/src/shell.rs" 1 's/^(    last\.extend\(\[Page::Experimental, Page::About\]\);\n)/$1    server.retain(|page| matches!(page, Page::Plugin(_)));\n    last.retain(|page| !matches!(page, Page::Experimental));\n/m'

# The browser's own page (imports, extensions, site data) is for the technical view; the agent's browser works without it.
edit "$src/plugin_host/ui/surfaces.rs" 1 's/^(pub fn settings_page_ids\(app: &App\) -> Vec<\(String, bool\)> \{\n    page_specs\(app, None\)\.into_iter\(\))/$1.filter(|(_, key, _, _)| crate::openbuild::page_offered(key))/m'

# Nor the rows and links about what OpenBuild decides (source/settings.rs); our own rows come first.
settings="$rust/features/settings/src"
cp "$here/source/settings.rs" "$settings/openbuild.rs"
echo 'pub mod openbuild;' >>"$settings/lib.rs"
edit "$settings/preferences.rs" 1 's/^        (\(self\.visible\)\(host\.settings\(\), host\)\n)/        crate::openbuild::offered(self.key.target) && $1/m'
general="$settings/pages/general.rs"
edit "$general" 1 's/\.child\(general\)\.child\(timeline\)\.children\(plugins\)/.children(plugins).child(general).children(Some(timeline).filter(|_| crate::openbuild::technical()))/'
edit "$general" 1 's/^(        )\(crate::rows_wrap\(\), crate::compact\(\)\),\n/$1(crate::rows_wrap(), crate::compact(), crate::openbuild::technical()),\n/m'
edit "$general" 1 's/^    (rows\.push\(terminal_placement_row\(p, placement\(s, p\)\)\);)\n/    if crate::openbuild::technical() {\n        $1\n    }\n/m'
# The sidebar holds the workspaces, so chats as tabs is no choice.
edit "$general" 1 's/^    let mut rows = super::sidebar_nav::rows\(s, p\);\n/$&    rows.clear();\n/m'
# The search finds only what the pages show.
edit "$settings/search/mod.rs" 1 's/^(fn build_index\(.*?\n)    out\n\}/$1    let pages = crate::shell::groups_with(s, inputs.plugin_pages).concat();\n    out.retain(|e| pages.contains(&e.page) && e.target.as_deref().is_none_or(crate::openbuild::offered));\n    out\n}/ms'
edit "$general" 1 's/Some\(help_link\)/Some(help_link).filter(|_| false)/'

# The technical view turns OpenCode's own built-ins on and off. Its commands take the place of the one
# that leads to OpenCode's feedback page.
edit "$src/plugin_host/runtime/boot/adapter.rs" 1 's/self\.plugins\.disabled = overrides\n/self.plugins.disabled = crate::openbuild::overrides(overrides)\n/'
edit "$src/shell/commands/mod.rs" 1 's/^    b\.add_command\(\n        CommandEntry::<App>::from_key\("feedback",(?:.*\n)*?    \);\n/    crate::openbuild::commands().into_iter().for_each(|entry| {\n        b.add_command(entry);\n    });\n/m'

# 5. The sidebar, always: it holds the workspace's chats. Whatever is stored or comes from OpenBuild 3 says otherwise, the
# mode is the sidebar and the list has every chat, and a sidebar that was closed while nobody could see it opens once.
nav="$rust/features/settings/src/new_navigation.rs"
edit "$nav" 1 's/^            mode: NavMode::Tabs,\n            sidebar_sort: SidebarSort::Recent,/            mode: NavMode::Sessions,\n            sidebar_sort: SidebarSort::Recent,/m'
edit "$nav" 1 's/^        \/\/ Side tabs were Tabs at the side.*?\n            mode: if side_tabs .*?\n            sidebar_sort: if side_tabs [^\n]*\n/        Self {\n            mode: d.mode,\n            sidebar_sort: d.sidebar_sort,\n/ms'
edit "$settings/stored.rs" 1 's/^    let v3 = (storage::read_json\(GLOBAL, V3\)\.filter\(Value::is_object\));/    let v3 = crate::openbuild::settled($1);/m'
edit "$src/shell/navigation/customize.rs" 1 's/^fn sort_menu\(s: &App\) -> Menu \{\n.*?\n(    Menu::new\(t!\("navigation\.view\.title"\)\)\n.*?)\n        \.submenu_value\("navv:sort",[^\n]*\n/fn sort_menu(_: &App) -> Menu {\n$1\n/ms'

# The rail: OpenCode has a full-height slot at the window's right edge only, and ours stands at the left, beside the
# sidebar and the page. OpenCode's peek at a closed sidebar starts at that same edge, so it goes; the settings
# window has no workspaces to choose.
edit "$src/shell/view/mod.rs" 1 's/^(        \.child\(crate::plugin_host::services::shaders::apply\(s, opencode_plugin_spec::ShaderTarget::Content, .*\))\n        \.children\(right\.elements\);/        .children(right.elements)\n$1;/m'
edit "$src/shell/view/mod.rs" 1 's/^        \.children\(sidebar::peek\(s\)\)\n//m'
# On a Mac the window's buttons stay at the top left when a narrow window has its title bar at the foot.
edit "$src/shell/view/mod.rs" 1 's/let win_bottom_caption = chrome\(\)\.bottom && chrome\(\)\.caption_w > 0\.0 && !rtl;/let win_bottom_caption = chrome().bottom;/'
edit "$src/shell/view/settings_window.rs" 1 's/\.children\(right\.elements\);/.children(right.elements.into_iter().filter(|_| false));/'

# The workspaces' servers run no automations (the bridge turns them off), so nothing leads there.
edit "$src/shell/navigation/list.rs" 1 's/\.child\(automations\.on_press\(\|s: &mut App, tx: &mut Tx\| crate::automations::toggle\(s, tx\)\)\)\n/.children(Some(automations).filter(|_| false))\n/'

# 6. Built-ins OpenBuild never runs are not built in.
edit "$rust/apps/desktop/embed_plugins.rs" 1 's/^( *let toml = dir\.join\("plugin\.toml"\);\n *if !toml\.is_file\(\)) \{/$1\n            || ["debug", "microsoft-office", "pairing", "ssh", "updater", "usage", "wsl"].iter().any(|id| dir.ends_with(id))\n        {/m'

# Our preview opens its page in OpenCode's browser, which a plugin otherwise may only beside OpenCode's own server.
edit "$src/plugin_host/native/browser/scope.rs" 1 's/let is_builtin = vmx\.half\.is_builtin\("browser"\);/let is_builtin = vmx.half.is_builtin("browser") || vmx.half.is_builtin("openbase");/'

# OpenCode's tips advertise its browser extension and other apps, the first an hour after the first start.
edit "$rust/features/tips/src/lib.rs" 1 's/^(fn poll_with\(.*\n    if )(!host\.persists\(\))/$1true || $2/m'

# Phone, tablet and desktop sizes for a page in the browser. OpenCode offers them in its development builds only.
edit "$src/plugin_host/native/browser/viewport.rs" 1 's/^        if (!matches!\(\n            crate::plugin_host::services::app::channel\(\),)/        if false \&\& $1/m'
edit "$rust/plugins/browser/init.js" 1 's/const deviceEnabled = App\.Channel === "local" \|\| App\.Channel === "dev";/const deviceEnabled = true;/'

# Nor does it load a person's own plugins: the workspace decides what runs beside its chats.
sources="$src/plugin_host/runtime/sources.rs"
edit "$sources" 1 's/if let Some\(data\) = \(env\.data_dir\)\(\) \{/if let Some(data) = (env.data_dir)().filter(|_| false) {/'
edit "$sources" 1 's/std::env::var_os\("OPENCODE_CONFIG_DIR"\)\.filter\(\|v\| !v\.is_empty\(\)\)/std::env::var_os("OPENCODE_CONFIG_DIR").filter(|_| false)/'

# Home is the overview and nothing else: the chats and their search are in the sidebar, and there are no
# projects to pick. OpenCode's slot there (`home.main`) stands between a search field and the list of chats.
edit "$src/shell/view/home.rs" 1 's/^    if connection_required\(s\) \{ return connection\(s, p\); \}\n/$&    if let Some(page) = crate::openbuild::overview(s, p) { return page; }\n/m'

# The overview stays when it is chosen again. OpenCode then goes back to the last chat, which may be another workspace's.
edit "$src/shell/tabs/actions.rs" 1 's/^(    pub\(crate\) fn toggle_home\(&mut self, tx: &mut Tx\) -> bool \{\n)        if self\.home_shown\(\) \{\n.*?^        \}\n/$1/ms'

# A workspace that does not answer offers another try, not another server.
edit "$src/shell/view/home.rs" 1 's/let add_server = \(!cfg!\(target_arch = "wasm32"\)\)\.then\(/let add_server = false.then(/'

# The sidebar lists the chats of the workspace that is open, not those of all.
edit "$src/shell/navigation/source.rs" 1 's/^    let server_filter = ServerFilter::with_visible\(\|\| visible_entries\.iter\(\)\.map\(\|e\| e\.key\(\)\)\.collect\(\)\);\n/$&    let server_filter = ServerFilter { hidden_servers: crate::openbuild::elsewhere(&visible_entries, &here), visible_keys: FxHashSet::default(), ..server_filter };\n/m'

# Help leads to OpenBase.one, not to OpenCode's pages, forum and issues.
edit "$src/shell/menus/app_menu.rs" 4 's/^        it\(opencode_i18n::key!\("desktop\.menu\.(?:documentation|supportForum|shareFeedback|reportBug)"\).*\n//m'
edit "$src/shell/menus/menubar.rs" 4 's/^        act_item\(m, "Help\/(?:Documentation|SupportForum|ShareFeedback|ReportBug)".*\n//m'
rename 's/https:\/\/opencode\.ai\/desktop-feedback/https:\/\/openbase.one/' "$rust/features/narrow/src/tabs.rs"

# 7. The bridge's folder beside the program.
edit "$src/plugin_host/services/app.rs" 1 's/Ok\(crate::arg\(&format!\("--\{name\}"\)\)\)/Ok(crate::arg(&format!("--{name}")).or_else(|| crate::openbuild::resources(&name)))/'

# 8. Folders of its own: settings and chats, the browser with its sign-ins, and nothing taken from an
# installed OpenCode.
dirs="$src/workspace/system/dirs.rs"
edit "$dirs" 1 's/^const APP_ID: &str = "rune-opencode";/const APP_ID: &str = "openbase-openbuild";/m'
edit "$dirs" 1 's/sibling\("co\.anomaly\.opencode"\)/sibling("openbase-openbuild.engines")/'
edit "$dirs" 1 's/Some\("stable"\) => &\["ai\.opencode\.desktop"\],/Some("stable") => &["one.openbase.openbuild"],/'

# 9. The browser engine out of the package (source/engine.rs), and never from OpenCode.
pane="$rust/crates/browser-pane/src"
cp "$here/source/engine.rs" "$pane/packaged.rs"
printf '\n#[cfg(feature = "engine")]\nmod packaged;\n' >>"$pane/lib.rs"
edit "$pane/source.rs" 1 's/unwrap_or_else\(\|\| SOURCE\.to_owned\(\)\)/unwrap_or_else(crate::packaged::index)/'

# 10. Name, words and pictures. Window title, app id and link scheme are build variables of OpenCode's. Its
# page about itself keeps its name, and is called OpenCode beside ours.
rename 's/"settings\.about\.[^"]*": "[^"]*"(*SKIP)(*FAIL)|\bOpenCode\b(?! (?:Console|Go|Free|Zen))/OpenBuild/' "$rust"/crates/opencode-i18n/locales/*/*.json
node "$here/source/words.mjs" "$rust/crates/opencode-i18n/locales"
# The plugin heads a new chat (`composer.before`), and the workspace's folder is the only place to work in.
edit "$src/shell/view/draft.rs" 1 's/^        \.child\(crate::egg::view::wordmark\(s, p, width, above_h\.map\(\|a\| 48\.0 \+ a\), p\.dark\)\)\n//m'
edit "$src/shell/view/draft.rs" 1 's/\.child\(tray\)/.children(Some(tray).filter(|_| false))/'
icons="$rust/apps/desktop/assets/icon-prod" brand="$here/brand"
cp "$brand/openbuild.ico" "$icons/icon.ico"
for size in 32 64 128; do cp "$brand/hicolor/${size}x$size/apps/openbuild.png" "$icons/${size}x$size.png"; done
cp "$brand/hicolor/256x256/apps/openbuild.png" "$icons/128x128@2x.png"
cp "$brand/hicolor/512x512/apps/openbuild.png" "$icons/icon.png"

# On Windows the launcher reads the version from the program file, which OpenCode gives a version of its own.
edit "$rust/apps/desktop-thin/build.rs" 1 's/win_install::EXE, THIN_VERSION\)/win_install::EXE, option_env!("OPENCODE_RUNE_VERSION").unwrap_or(THIN_VERSION))/'

finish "OpenBuild (OpenCode $tag, desktop)"
echo "The sources are in $dir and $work; README.md says how to build and run them"
