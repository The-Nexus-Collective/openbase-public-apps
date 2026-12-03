# OpenPDF

PdfCraft ([storytold/pdfcraft](https://github.com/storytold/pdfcraft), MIT OR Apache-2.0) as an
OpenBase.one desktop app. PdfCraft's documents, panels and tools stay as upstream releases them;
OpenBase.one lays out its window as a Mac document window and adds a shell around it:

- **Window layout** (`look/native_look.rs`): one toolbar (sidebar, page and zoom, then markup,
  *Fill & Sign*, the inspector and a search field that finds text, ⌘F), a source-list sidebar
  (the document's panels with their counts, then every tool) and an inspector on the right that
  shows the panel or tool chosen last. PdfCraft's quick bar is the markup row under the toolbar,
  shown by the pen button. Shell components and PdfCraft's chrome take the person's accent
  colour. PdfCraft's document tabs show only while more than one document is open; its mode bar,
  Tools pane and rail are not drawn. The browser version keeps PdfCraft's own layout.

- **Workspace rail** along the whole left edge, drawn as OpenTeams draws it: a tile per workspace
  in the workspace's colour (the same in every OpenBase.one program), the person at the bottom
  with *Add workspace* and *Sign out*. The drive, the assistant and the toolbar work in the
  workspace chosen there; a link switches to its file's.
- **Toolbar** above PdfCraft's chrome, right of the rail (on macOS it is the title bar, beside the
  traffic lights): as a Mac window's title, the active document's name, where it lives and
  whether its last save is in OpenBase.one (the workspace's name while no document is open);
  sign-in; and *✦ Assistant* (⌘J). No commands: those are in the menus.
- **OpenBase.one file dialog** on the drive of the chosen workspace, from *File › Open from
  OpenBase.one…* and *File › Save to OpenBase.one…* (the native menu bar on macOS, the window's
  menu bar elsewhere). PdfCraft's own Open/Save dialogs keep working for files on this computer.
- **Working copies**: a drive PDF opens as a local file (cache folder, per workspace and file).
  Every save in PdfCraft stores a new version of the drive file. Files the person may only read
  stay local and say so. A local PDF can be stored in a drive folder; later saves become versions.
- **One editor at a time**: a window that opens a drive file opens an edit session
  (`openbase_desktop::EditSession`, a 90-second lease renewed every 30 seconds). The first
  window edits; every other window, here or in another OpenPDF, reads and the bar says who
  edits ("Mia Muster (OpenPDF) is editing the file right now"). Saves carry the session; the
  server refuses a save from a window that doesn't hold the lock (`409 locked`), and the bar
  says someone else is editing the file. When the editor closes, the next window to renew takes over.
- **Links**: `openbase-pdf://open?workspace=<tenant>&file=<id>&name=<name>` opens a drive file in
  a window of its own (`shell/src/links.rs`), from the web app or the launcher.
- **The person's assistant**, docked on the right: same threads, memory and rights as on the web,
  plus tools for this window (see below).

## Layout

OpenPDF is the desktop variant of the essential `pdf` (`../`, the web and phone app). Its
manifest names the fork: `upstream` (PdfCraft's repo, tag and licence) and
`desktop: { name: 'OpenPDF', program: true }`.

| Path | What |
|---|---|
| `sync.sh` | Checks out `upstream.tag` of `../openbase.app.ts`, adds the OpenBase.one crates, generates `apps/openbase-pdf`; beside it (`.upstream.craft-i18n/`) the interface translations at the commit PdfCraft pins in `craft-i18n.rev`. |
| `build.sh` | Builds one target into one package, as OpenBase.one's desktop build machines call it (`openbase_guide("desktop")`), with the licenses inside and the translations embedded (the interface follows the system language). |
| `web.sh` | Builds the browser version from the same sources, for the app's `public/upstream/`, translations embedded (it follows the browser's languages). |
| `shell/` | The `openbase-pdf-shell` crate: bar, dialog, sync, window tools. |
| `look/native_look.rs` | OpenPDF's window layout, which `sync.sh` puts into PdfCraft's `ui-egui` crate. |

From OpenBase.one's desktop SDK (`OPENBASE_DESKTOP_SDK`: the `desktop/` folder of the OpenBase.one platform; the build machines set it):

| Path | What |
|---|---|
| `crates/openbase-desktop` | Shared with the launcher and the web runtime: sign-in, keychain account, drive, assistant client. |
| `egui` | The `openbase-desktop-egui` crate, shared with the launcher: account widgets, workspace rail, assistant panel and consent. |
| `upstream.sh` | The checkout, copy and anchored-edit helpers `sync.sh` uses. |

`apps/openbase-pdf` is PdfCraft's `apps/pdfcraft` with anchored edits (`sync.sh` lists them):
the name and app id (the bundle id, `OPENBASE_DESKTOP_BUNDLE`, default `one.openbase.openpdf`),
its own settings/log folders and single-instance socket, one UI control channel shared by
`--control` and the shell, `links::take` on the arguments before PdfCraft reads them, the Windows
version info, and `Shell::new(app, …)` around PdfCraft's app. In PdfCraft's crates `sync.sh`
changes only the name and brand, the update check, quiet notice bars, and two hooks:
`PdfCraftApp::host_menu`, File menu items the shell adds (shown after the command each names,
enabled as the shell says), whose clicks come back in `host_clicks`; and
`PdfCraftApp::native_look`, which, when the shell sets it, draws the window with
`look/native_look.rs` instead of PdfCraft's tab strip, mode bar, Tools pane and rail. The module
uses PdfCraft's crate-internal API, so a PdfCraft update that changes it fails the build, not the
sync.

`sync.sh` also makes `apps/openbase-pdf/packaging/` from PdfCraft's manifests, which `build.sh`
packs: `linux/<bundle>.desktop` (PDFs and `x-scheme-handler/openbase-pdf`) and
`macos/Info.plist.in` (name and bundle id).

## Build

```bash
export OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK>
desktop/sync.sh                              # checkout in desktop/.upstream (git-ignored)
cd desktop/.upstream
cargo build --release -p openbase-pdf        # PdfCraft's toolchain (rust-version in its Cargo.toml)
cargo test -p openbase-pdf-shell
```

A package, as the build machines make it:

```bash
OPENBASE_DESKTOP_VERSION=1.0.0 desktop/build.sh linux-x86_64 out/
```

| Target | Package |
|---|---|
| `linux-x86_64` | `openpdf-<version>-linux-x86_64.AppImage` (appimagetool and its runtime pinned by SHA-256) |
| `macos-universal` | `openpdf-<version>-macos-universal.dmg` (arm64 and x86_64 in one `.app`) |
| `windows-x64` | `openpdf-<version>-windows-x64-portable.zip` |

`OPENBASE_ORIGIN` points the app at another server (default: production).

## Updating PdfCraft

1. Set the new `upstream.tag` in `../openbase.app.ts`, run `sync.sh`.
2. If an anchor moved, the script stops and names the edit; adapt it to the new `main.rs`.
3. Build, run `cargo test -p openbase-pdf-shell`, try opening, saving and the assistant, publish
   the app. Publishing builds the browser version (`web.sh`) and the desktop packages from the same tag.

The shell uses PdfCraft's public API only: `PdfCraftApp` (`eframe::App`, `open_path`, `notify`,
`active`/`views`/`session`, `window_title`), the UI control channel (`attach_control`,
`ui.state`, `ui.commands`, `ui.command`, `ui.set`, `ui.inspect`, `ui.click`) and the read-only
automation tools (`pdfcraft_automation::tools`, `Automation::call`). A release that changes these
fails to compile here, not at run time.

## The assistant in the window

Each round the window sends its state (OpenBase.one workspace, where the active document lives,
PdfCraft's `ui.state` without geometry) and these tools; the assistant calls them as
`window_<name>`, the shell runs them and the turn continues with the results:

| Tool | Through | |
|---|---|---|
| `list_commands` | `ui.commands` | Menu commands with label, menu, shortcut, availability: "where is …?" |
| `run_command` | `ui.command` | Asks the person first for commands that remove content, sign, print or encrypt. |
| `set_view` | `ui.set` | Page, zoom, layout, panel, mode, tool, command search, theme. |
| `find_controls` | `ui.inspect` | Controls on screen by words. |
| `point_at` | `ui.inspect` | Rings a control for a few seconds, to show the person where it is. |
| `click` | `ui.click` | Asks first for controls that delete, redact, sign, print or encrypt. |
| `open_drive` | shell | Opens the OpenBase.one file dialog. |
| `file_versions` | OpenBase.one | The versions of the drive file: number, size, when, by whom. |
| `open_version` | OpenBase.one | Opens an earlier version read-only in a tab of its own; the current file stays as it is. |
| `share_file` | OpenBase.one | Shares the drive file with a person of the workspace (by name or e-mail) as viewer, commenter, editor or manager. Asks the person first. |
| `read_text`, `find_text`, `document_info`, `list_comments`, `list_form_fields`, `list_bookmarks` | automation | Read-only, on the active document as saved. Schemas come from PdfCraft. |

Commands count as needing consent when PdfCraft's automation marks the tool behind them as
destructive, or when their name says delete, remove, redact, sanitize, flatten, encrypt, protect,
sign, certify, print, discard, revert, clear or replace.

## Packages

- Icons: OpenPDF's own, the app's icon (`../brand/icon.svg`) rounded for the desktop (`brand/openpdf.svg`, `brand/openpdf-1024.png`, sizes by `brand/render.sh`); `sync.sh` puts them
  in for the window and the `.exe`, `build.sh` makes the macOS `.icns` from them.
- Windows: `packaging/openpdf.wxs` with `.pdf` under "Open with" and Default apps, the
  `openbase-pdf://` scheme and a Start-menu entry; `build.sh` builds it with `wix` when the
  machine has it.
- macOS: the plist registers `openbase-pdf://`; the links arrive as GetURL Apple events
  (`links::listen`, `openbase_desktop::platform`), also while OpenPDF runs.
- Signing: `build.sh` signs when the build machine names its keys (`OPENBASE_SIGN_MAC_IDENTITY`,
  `OPENBASE_SIGN_MAC_NOTARY_PROFILE`, `OPENBASE_SIGN_WIN_CERT`); the keys stay in its keychain or
  certificate store. With the team in the server's `OPENBASE_DESKTOP_MAC_TEAM` the launcher
  installs the signed macOS builds.

## Known gaps

- Crash recovery uses PdfCraft's recovery folder (it is chosen inside `pdfcraft-ui-egui`), so an
  unsaved PdfCraft document can be offered for recovery in OpenPDF and the other way round.
- Windows: without the WiX toolset on the build machine the package is the portable ZIP, which
  registers nothing. The MSI (`packaging/openpdf.wxs`) leaves out PdfCraft's OCR models and fonts.
- Help ▸ Check for updates looks at PdfCraft's releases; OpenPDF updates come from the OpenBase.one
  launcher.
