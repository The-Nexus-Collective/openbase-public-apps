# OpenBuild, the program

OpenCode v2.7.0, whose desktop is a Rust program, with OpenBuild's screens and what building an OpenBase.one app needs on a computer ([ADR 0144](https://github.com/The-Nexus-Collective/openbase/blob/master/docs/adr/0144-openbuild-moves-to-opencodes-rust-desktop.md)). `openbase.app.ts` pins the release.

OpenBuild is published from [`openbase-public-apps`](https://github.com/The-Nexus-Collective/openbase-public-apps), and its programs are built from the version published there. `essentials/openbuild` in the platform's own repository is a copy. The desktop SDK (`OPENBASE_DESKTOP_SDK`) and the build machines' workflow are in the platform's repository.

- `plugin/`: OpenBuild's screens, one plugin of OpenCode's desktop. `app.js` runs the bridge once per program, `init.js` draws in each window. The texts are in `locales/`, in all four languages.
- `host/`: the bridge (Rust, on the desktop SDK). It signs in through the launcher, runs one OpenCode server per workspace, guards it, and copies the chats before a newer OpenCode opens them.
- `source/`: our own Rust files inside the program, and OpenCode's words we replace (`words.json`).
- `sync.sh`: puts it all together from OpenCode's pinned tag. A missed anchor stops it.
- `build.sh`, `join.mjs`, `plist.mjs`, `permissions.json`: the packages for macOS and Windows. `engine.mjs`, `engine.json`: the browser engine in them.
- `check-package.sh`, `start/`: open a finished package and start what is in it.
- `tests/`: the plugin and the build scripts. `server/`: the real bridge with the real server.
- `dev/`: a Linux build, a stand-in for OpenBase.one with made-up people and a scripted model, a release without the store, and the measuring.

## Run it on Linux

```bash
export OPENBASE_DESKTOP_SDK=<OpenBase.one's repository>/desktop
bash sync.sh                                  # into .upstream and .work
bash dev/build.sh
node dev/platform.mjs 4600                    # in a second terminal
```

Copy `opencode-desktop` and the folder `i18n` from `.upstream/packages/desktop/target/release-quick` into one folder. Copy them together every time: the program refuses texts of another build and then speaks English only. Beside them goes a folder `openbuild` with what `server/prepare.sh` puts together and the folder `engine` that `dev/build.sh` left in `release-quick/openbuild`. Then:

```bash
OPENBASE_ORIGIN=http://127.0.0.1:4600 ./opencode-desktop
```

`--renderer cpu` runs it without a graphics card, and `--plugin-dir <folder with openbase/>` takes the plugin from there without a build. Start the program again after a change to the plugin. Started like that it forgets the open chats, because the workspaces are gone for a moment while the plugin is replaced; the built-in plugin keeps them.

Three things to know when writing the plugin:

- Work that waits has to start with `task.spawn` or `store.run`, or it never goes on after its first `await`.
- Element keys share one space with OpenCode's own, whose menus open at an element by its key.
- A slot around the message field (`composer.*`) goes in through `store.addComposerSlot`. In v2.7.0 neither a signal nor `Contribution.Refresh` draws those again, although OpenCode's types promise both. The other slots follow a signal.

## Tests

The workflow "OpenBuild tests" runs all of them on every pull request that is ready and touches the program, here and in the platform's repository. An update of OpenCode is a new tag in `openbase.app.ts`, so it goes through them.

| What | Asks |
|---|---|
| `sync.sh` | Does every edit still find its place? |
| `tests/types.sh` | Does the plugin fit OpenCode's own types? |
| `node --test 'tests/*.test.mjs'` | Do the screens decide right, does every text exist in every language? |
| `tests/settings.sh` | Does everyone have the sidebar: after an update from 3.x, after one from 4.0.0, on a new computer? |
| `rustc --test source/engine.rs`, `cargo test` | Where the engine comes from, and the bridge's own tests |
| `server/server.test.mjs` | Does the real server keep what we promise? See below |

The server tests start the bridge with OpenCode's published server and try to get past it:

- The proxy wants its password and refuses other origins. The server listens on this computer only and has a password of its own.
- OpenBase.one is the only provider, ours is the only MCP server, OpenCode's own agents are off.
- No other device can be paired.
- A script the agent writes cannot reach OpenCode's API or start a chat there, nor can the agent with a tool.
- A subagent starts no subagent.
- A script that fetches a page still asks the person. The tool `webfetch` is gone, the permission is not.
- An attached file lies in the workspace's `.uploads`, and the agent can read it.
- A server ends by itself when its bridge was killed. It runs with `--stdio` and stops when its input closes, which every system does, so Windows needs no job object.

They do not cover that `shell` can read outside the workspace: the rule about folders binds OpenCode's file tools only.

## The edits

`sync.sh` makes 52 edits in OpenCode's desktop and two replacements in all texts and links. Of our own it adds `source/openbuild.rs`, `settings.rs` and `engine.rs`.

| Edit | Where | Why no plugin does it |
|---|---|---|
| Sign-in before everything (3, and our module) | `shell/view/mod.rs`, `shell/input/keys.rs`, `shell/commands/mod.rs`, `lib.rs` | `window.overlay` can cover the window, but shortcuts and the command palette work under it. The plugin draws the sign-in; the edits only keep the rest shut |
| Only our workspaces are servers (2) | `workspace/servers/registry.rs`, `mod.rs` | A plugin adds servers. It cannot remove the program's own or those added by address |
| No choice of model, effort or agent, and no advice to connect a provider (5) | `composer/toolbar.rs`, `home/tip.rs`, `opencode-kernel/src/commands.rs` | The pickers, their commands and the advice are not slots |
| Settings without servers, providers, models and experiments, and without rows OpenBase.one decides (9) | `features/settings/src/shell.rs`, `preferences.rs`, `pages/general.rs`, `search/mod.rs`, `plugin_host/ui/surfaces.rs` | A plugin adds pages and rows. It cannot hide one |
| The technical view, and the account's language (2) | `plugin_host/runtime/boot/adapter.rs`, `shell/commands/mod.rs` | A plugin cannot turn other plugins on or off, nor set the language |
| **Always the sidebar, with every chat** (4) | `features/settings/src/new_navigation.rs`, `stored.rs`, `shell/navigation/customize.rs` | OpenCode lets the person choose between chats as tabs and the sidebar, and reads the choice from the stored settings. With tabs the workspaces, the overview and the account would have no place. `source/settings.rs` also repairs what OpenBuild 3 and 4.0.0 stored (below) |
| **The rail at the left edge** (4) | `shell/view/mod.rs`, `settings_window.rs` | The slot `window.right` is the only one as high as the window, and it stands at the right edge. The edit moves it to the left. OpenCode's peek at a closed sidebar comes from that edge, so it goes, and the settings window has no rail. A Mac's window buttons never lie on the rail |
| No Automations in the sidebar (1) | `shell/navigation/list.rs` | A fixed row. Our servers run no automations |
| The sidebar lists the chats of one workspace (1) | `shell/navigation/source.rs` | The list is not a slot |
| **The overview is a page of its own** (1) | `shell/view/home.rs` | The slot `home.main` stands between OpenCode's search field and its list of chats, and scrolls in a box of its own. The edit gives the slot the whole page |
| The overview stays when it is chosen again (1) | `shell/tabs/actions.rs` | OpenCode's button then goes back to the last chat, which may be one of another workspace |
| No "Add server" on the page of a workspace that does not answer (1) | `shell/view/home.rs` | A fixed button |
| Help leads to OpenBase.one (2, and the links) | `shell/menus/app_menu.rs`, `menubar.rs`, `features/narrow/src/tabs.rs` | Fixed entries |
| Built-in plugins left out, none of the person's own loaded (3) | `embed_plugins.rs`, `plugin_host/runtime/sources.rs` | Decided before any plugin runs. Left out: debug, microsoft-office, pairing, ssh, updater, usage, wsl |
| No tips for OpenCode's browser extension and other apps (1) | `features/tips/src/lib.rs` | Not a plugin. The first comes an hour after the first start, so a short look at the program never shows it |
| Phone, tablet and desktop sizes in the browser, which the preview can open (3) | `plugin_host/native/browser/viewport.rs`, `scope.rs`, `plugins/browser/init.js` | OpenCode offers the sizes in its development builds only, and lets another plugin open a page only beside its own server. OpenBuild has always had the sizes |
| The bridge's folder (1) | `plugin_host/services/app.rs` | A plugin cannot ask where the program lies |
| The browser engine out of the package (1, and our module) | `browser-pane/src/source.rs`, `lib.rs` | Its address is fixed when the program is built, and where the program lies is known only when it runs |
| Folders of our own (3) | `workspace/system/dirs.rs` | Fixed names. Without this OpenBuild and an installed OpenCode share settings and browser sign-ins |
| Name, words and logo (2, the texts and the pictures) | locale files, `shell/view/draft.rs`, `assets/icon-prod` | No official way. Window title, app id and link scheme are build variables |
| Our version on Windows | `desktop-thin/build.rs` | The launcher reads it from the program file, which carries a version of OpenCode's own |

## Existing chats

Before a server of a new OpenCode version starts for the first time, the bridge copies the workspace's database to `before-update/`. If that fails the workspace does not start and says why. OpenCode's migrations only go forward; to go back, put the copy in place of `data/opencode`.

Tested with a history the OpenCode of OpenBuild 3.x (v2.4.4) wrote: 304 chats, one of them with 492 messages, one with a picture and one with an interrupted turn. v2.7.0 was ready after 0.4 s, all chats were listed with their names, and those three each answered a new message.

The account file and the folders stay as they are. Whether the sign-in survives on macOS and Windows depends on the app's signature and can only be tried with a signed build.

### The window's settings

A finished build carries the settings of OpenBuild 3.x over at its first start, with OpenCode's own import: it reads the Electron program's folder (`one.openbase.openbuild`) and never writes there. A development build or one with another data folder looks for OpenCode's own folder instead and finds nothing, so **an update from 3.x can only be tried with the stable channel**, which `dev/build.sh` uses.

| What 3.x left | What happens |
|---|---|
| Theme, text size, fonts, zoom, shortcuts, sounds, notifications, the window's place, texts not sent yet, sign-ins of the browser | Carried over |
| Chats as tabs, and a closed sidebar. 3.x stored both without showing it | Not kept: the sidebar opens. 4.0.0 took them over and showed only a bar at the top; its stored settings are repaired the same way, once. Who closes the sidebar after that finds it closed, with the button at the top left to open it |
| "Accept permissions automatically" | Off. This OpenBuild has no switch for it |
| The chats that were open | Not reopened. All of them are in the list |
| Servers, models, projects | OpenBuild's workspaces are the only servers, whatever is stored |

`tests/settings.sh` runs that import on a database like the one 3.9 leaves and checks this.

### Also tried with that history


- **The disk is full.** The workspace does not start and says that the chats could not be copied and were left alone. The half copy is removed, the chats are as they were, and the next start with room makes the copy.
- **A server of the old version still runs on the chats,** as after a crash of the old bridge. The copy is whole, the new server starts beside it and both list the chats.
- **Going back.** The old server reads the copy put in place of its database.

OpenBuild 3.x also leaves things of its own behind: its window's settings and caches, and the second server its desktop started for itself. That server runs from the person's settings folder with its own data, so it holds neither the chats nor the program's folder. It takes 170 MB of memory until the computer is restarted.

**Why some chats stayed unnamed:** OpenCode asks for a chat's name beside the first model request. If the answer is complete before the request for the name reaches the bridge, the turn is over and the bridge refuses it. Only a model that answers at once does that; the first stand-in did. With answers at a real model's pace every chat got its name, also when naming took 6 s. If it does happen, the next message names the chat. Nothing had to change.

## Measured

OpenBuild 3.x (OpenCode v2.4.4) and this one (v2.7.0) on the same Linux machine: 4 cores, no graphics card, both drawing with the processor. The release profile, the stand-in for OpenBase.one, the scripted model, one signed-in person, the same page and the same message. `dev/measure.py` takes the numbers and says how. macOS and Windows are not measured, and a graphics card changes the start.

| | v2.4.4 | v2.7.0 | |
|---|---|---|---|
| Start until a window shows (5 runs) | 0.37 to 0.40 s | 0.14 to 0.15 s | better |
| Start until "New chat" is complete (5 runs) | 2.97 to 3.01 s | 1.53 to 1.70 s | better |
| Memory at rest (2 readings) | 819 and 826 MB, 14 processes | 417 and 412 MB, 4 processes | better |
| Memory after one turn, preview open (2 readings) | 897 and 917 MB, 16 processes | 777 and 765 MB, 14 processes | better |
| **The program as a zip**, which is all a person downloads | 323 MB | **354 MB**, of which the browser engine is 139 MB | **worse** |
| On disk after the first start | 1,094 MB, of which 267 MB is a copy of the server | 992 MB, of which 139 MB is the packed engine and 375 MB the unpacked one | better |
| The macOS package | 764 MB (3.9.0) | about 851 MB: 558 MB built without the engine, and 293 MB for the engines of both architectures | worse |
| The Windows package | 464 MB (3.9.0) | about 464 MB: 313 MB built without the engine, and 151 MB for it | the same |

- The start of v2.7.0 was measured with our plugin loaded from a folder, not built in as in a release.
- Memory is that of all processes together, the browser engine included, with shared pages counted once (PSS).
- 170 MB of v2.4.4's memory is a second server that OpenCode's desktop starts for itself and leaves running after the window is closed. Without it v2.4.4 needs about 735 MB after a turn, a little less than this one. This one starts only our servers.
- The sizes leave out git, node and our command line, which are the same in both. This program is stripped, as in a release.
- The engine starts with the first preview. A person who opens none stays at the lower number.

## macOS and Windows

- `build.sh macos-universal` builds OpenCode's app for each architecture, joins them (`join.mjs`), writes the permission texts in four languages (`plist.mjs`), adds the browser engine, signs from the inside out, notarizes and makes the disk image. Without the signing variables it signs ad hoc. macOS 13 is the minimum. The bundled Node.js is built for macOS 13.5; on 13.0 to 13.4 it was not tried.
- `build.sh windows-x64` makes the portable zip the launcher expects and checks the version it will read.
- Both take the variables of OpenBase.one's build machines (`desktop-programs.yml` there). On macOS those are the Developer ID identity and the notary profile. On Windows it is the certificate's thumbprint in `OPENBASE_SIGN_WIN_CERT`; no step installs a certificate there, so it must already be on the machine or the program stays unsigned.
- Windows needs a machine with 8 processors and 28 GB: one compiler process took 11.3 GB on Linux, and the machine with 4 has 14 GB. The compilers write into the temporary folder there, because paths may not be longer than 260 characters.
- macOS takes 34 minutes, Windows 36, without notarizing. The build machine stops a build after 90.

### A release without the store

The workflow "OpenBuild release rehearsal" in the platform's repository builds both packages with the script the build machines run and a stand-in for the store (`dev/release.mjs`), unsigned. Then the machine opens its package and starts every program in it (`check-package.sh`). At the end it starts OpenBuild itself (`start/check.mjs`) and fails unless the window opens, the browser engine is unpacked out of the package and the program still runs. A release runs the same check on the signed package before it hands it over. The packages and a picture of each window stay a week as the run's artifacts.

It starts by hand or with a label on a pull request there: `openbuild: rehearse`, or with `macos` or `windows` behind it for one system.

A package from there has no signature, so the system blocks it until its mark as a download is gone: `xattr -dr com.apple.quarantine <file>` on a Mac, `Unblock-File <file>` in PowerShell. It uses the chats of the OpenBuild on the computer and moves them to the new OpenCode's format. Quit that OpenBuild first and copy its folder (`~/Library/Application Support/openbuild`, `%LOCALAPPDATA%\openbuild`).

## The browser engine

The engine (Chromium) lies in the package as the archive OpenCode publishes and signs: `openbuild/engine`, with an `index.json` that names it. At the first start, before anyone signs in, OpenCode's own code checks the archive's size, hash and signature, and unpacks it into the person's folder. It asks nobody: the index in the package is the only place it knows, also for its look for updates. Until it is unpacked, a preview opens in the person's own browser.

- `engine.json` pins version, size and hash. `engine.mjs` fetches the archives on the build machine and stops when the pinned OpenCode wants another engine. After an update of OpenCode, `node engine.mjs .upstream --pin` writes the new one.
- The macOS package holds the archives of both architectures, because one half's would differ. Nothing of ours signs or changes them: macOS and Windows run the engine for OpenCode's signature. Every program in the macOS archives has the hardened runtime, a Developer ID signature with a secure time and no debugging right, which is what Apple's notary asks of programs inside an archive.
- For Linux nobody signs it, so `dev/build.sh` compiles the pinned hash in.
- OpenCode's engine for office documents is switched off. OpenBuild has no use for it and it would come from OpenCode.

## Checked by hand

In the window of the Linux build with the plugin built in, against the stand-in for OpenBase.one with a scripted model:

| What | How |
|---|---|
| Attach a file through the plus menu | In the window: chosen in the system's dialog, stored in `.uploads`, read by the agent |
| Attach by paste (a picture, a file) and by drop (a file) | In the window: both files stored in `.uploads`, the picture shown in the message |
| Dictate in a new chat and in an open one, and send while recording | In the window, with a stand-in microphone and transcription |
| The last chat and its preview reopen after a normal quit | In the window. On Linux closing the window ends the program and its servers, as in 3.x. Windows takes the same way in the code; on macOS the program stays in the Dock, as before |
| The update from 3.9 and from 4.0.0, with the folders those left | In the window: the sidebar is open, the rail has both workspaces |
| Publish one part, publish all, take back, ask before changing | In the window. The platform's side is the stand-in's |
| Preview, the same page in the browser with phone sizes | In the window |
| Pairing, scripts, subagents, killed bridge | By `server/server.test.mjs`, with the real server |
| On a computer without any network but its own, with OpenBase.one's stand-in on it | The window opens after 0.5 s, the engine is unpacked a second later. Signing in, a message, a finished turn and its preview work. A trace of every connection the program and all it started tried shows this computer's own addresses and Chromium's test whether there is IPv6, no name lookup and no address of OpenCode |
| On macOS and Windows | By the release rehearsal (above) only: every program starts, the window opens. Nobody has worked with it there |
| A signed build, a real microphone, the real platform, a real model | Not checked |

## Known gaps

None of them stops building, previewing or publishing.

- The preview has no address line and no phone sizes of its own. The button at its right opens the page in the browser, which has both.
- While a recording runs, OpenBuild 3.x refused to send. This one sends the text, and the recording goes on in the same field. On the overview or in the settings it stops and waits in the next message field. Another workspace neither sees nor pays for it: it waits in the one it was spoken in.
- `@` in the message field offers OpenCode's own skills and subagents (`opencode`, `report`, `browser`, `general`, `explore`).
- "Browser settings" in the browser's menu opens a page that the settings list only in the technical view.
- The browser engine is stored twice, packed in the program and unpacked.

Risks that stay: the plugin contract is young, and a changed meaning stops no build, so every update of OpenCode needs a look at the running program beside the tests. A new version can bring tools that are allowed unless we deny them, as `opencode_api` was; the server tests name those we know.
