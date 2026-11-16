# OpenTeams

The native desktop program of the essential `teams` (`../`, the web and phone app): channels,
direct messages and threads of an Openbase.one workspace. The manifest says
`desktop: { name: 'OpenTeams', program: true }`; the store builds it for macOS and Windows and the
Openbase.one Launcher installs and updates it.

One Rust engine holds everything that is not drawing; each system draws it with its own toolkit,
so scrolling, text, menus, focus, accessibility and transitions are the system's own:

- **macOS**: SwiftUI and AppKit (`macos/`), macOS 14 or later.
- **Windows**: WinUI 3 with Mica (`windows/`), Windows 10 1809 or later.

The apps only draw what the engine hands them and tell it what the person did. The engine
(`engine/`, exposed through [UniFFI](https://mozilla.github.io/uniffi-rs/)) runs on its own thread,
does every network and disk access there, and after each change says which views changed
(account, sidebar, conversation, thread, search, browse, people, notice). The app reads just those
again and redraws the rows whose content changed.

## What it does

- **Local first**: every workspace keeps its sidebar, people and recent messages in SQLite
  (`openteams-<server>.sqlite` in the app's data folder). A conversation opens at once from what
  was kept, and the server's newest page takes over when it arrives.
- **Workspace rail** with each workspace's unread direct messages and mentions; every workspace
  keeps its own connection, so switching is instant and badges stay current in the background.
- **Sidebar**: starred, channels, direct messages, unread in bold with counts; a context menu
  stars, mutes and leaves. *Neuer Kanal*, *Direktnachricht* and *Kanäle durchsuchen* open dialogs.
- **Conversation**: messages grouped by sender and time, day dividers, a *Neu* line at the first
  unread message, mentions, links with their previews, code, files, reactions (quick ones or the
  emoji picker), edit, delete, pin, a hover toolbar. The composer suggests people after `@`; Enter
  sends, Shift+Enter starts a new line.
- **A window, not the whole history**: an open conversation keeps at most 300 messages. Scrolling up
  pages older ones in, scrolling down pages them back, and *Zu den neuesten Nachrichten* jumps to
  the end. The message the person reads stays in place while messages above it come or go.
- **Outbox**: messages appear at once and are sent with an idempotency key, so a retry never posts
  twice. Until the server has them they are kept in the store and sent again when the connection is
  back, also after a restart. What the server refuses waits with *Erneut senden* and *Verwerfen*.
- **Threads** beside the conversation, with their own composer and typing line; *Auch an den Kanal
  senden* also puts the reply into the conversation.
- **Search** (⌘K / Strg+K) over the messages the person may read; a hit opens its conversation or
  thread at that message.
- **Live**: the app's `_live` stream (resumed by cursor after a drop), presence and typing, read
  marks while the window is in front, *Jetzt besprechen* through the workspace's meeting provider.

OpenTeams talks only to the `teams` app's own actions and data, the same ones the web app uses;
it needs the app installed in the workspace and says so when it is not.

## Layout

| Path | What |
|---|---|
| `engine/` | The `openteams-engine` crate: `lib.rs` (the UniFFI surface), `core.rs` (the engine thread, accounts), `space.rs` (one workspace), `conv.rs` (the message window), `view.rs` (what the apps draw), `store.rs` (SQLite), `outbox.rs`, `backend.rs` (the app's routes), `demo.rs` (a sample workspace). |
| `macos/` | The macOS app (Swift package). `build.sh` generates `Sources/OpenTeams/Engine/` and the FFI header. |
| `windows/` | The Windows app (`OpenTeams.csproj`). `build.sh` generates `Engine/` with uniffi-bindgen-cs. |
| `brand/` | Icons (`render.sh` draws them from the store icon). |
| `packaging/` | macOS `Info.plist`, Windows installer (WiX v5). |
| `sdk.sh` | Puts the desktop SDK's `openbase-desktop` crate (sign-in, workspaces, the app's routes, updates) beside the engine. |
| `build.sh` | Builds one target into one package, as the desktop build machines call it (`openbase_guide("desktop")`), with the licenses inside. |

## Run it

The engine on any system, with its tests:

```sh
./sdk.sh
cd engine && cargo test
```

The apps, from a build (`build.sh macos-universal out` or `build.sh windows-x64 out`, which also
generates the bindings): `--demo` (or `OPENTEAMS_DEMO=1`) opens a sample workspace without an
account, with a busy channel of 10,000 messages and a colleague who keeps writing.
`OPENBASE_ORIGIN=http://localhost:3000` signs in at a local platform instead of openbase.one.

```sh
OPENTEAMS_ENGINE_LIB=$PWD/engine/target/universal swift run --package-path macos OpenTeams --demo
dotnet run --project windows -- --demo
```
