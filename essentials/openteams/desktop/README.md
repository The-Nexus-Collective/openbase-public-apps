# OpenTeams

The native desktop program of the essential `teams` (`../`, the web and phone app): channels,
direct messages and threads of an Openbase.one workspace, written in Rust with egui like the
Openbase.one Launcher and OpenPDF. The manifest says `desktop: { name: 'OpenTeams', program: true }`;
the store builds it for macOS and Windows and the Openbase.one Launcher installs and updates it.

- **Workspace rail** along the left edge, the same in every Openbase.one program, with each
  workspace's unread direct messages and mentions. Every workspace keeps its own connection, so
  switching is instant and badges stay current in the background.
- **Sidebar**: starred, channels, direct messages, unread first in bold with counts; a context
  menu stars, mutes and leaves. *Neuer Kanal*, *Direktnachricht* and *Kanäle durchsuchen* open
  dialogs.
- **Conversation**: messages grouped by sender and time, day dividers, a *Neu* line at the first
  unread message, mentions, links with the previews the server made of them, code, files (opened
  from a local cache), reactions with an emoji or a few words, edit and delete, *Zitieren*, a hover
  toolbar. Messages an integration posted show its name with an *App* tag. The composer suggests
  channel members after `@`; Enter sends, Shift+Enter starts a new line, ↑ in the empty composer
  edits the person's newest message.
- **A window, not the whole history**: an open conversation keeps at most 300 messages (trimmed
  past 320). Scrolling up pages older ones in and drops the newest; scrolling down pages them back,
  and *Zu den neuesten Nachrichten* jumps to the end. The place the person reads stays put while
  messages above it come or go.
- **Outbox**: messages appear at once and are sent with an idempotency key, so a retry never posts
  twice. Until the server shows them back they are kept in `openbase/openteams/outbox-<server>-<workspace>.json`
  in the system's config folder, beside the account file of the Openbase programs, and sent again
  when the connection is back (on reconnect and with growing pauses), also after a restart, unless
  the conversation already holds a message with their key. What the server refuses waits with
  *Erneut senden* and *Verwerfen*; only the person who wrote a message sends it.
- **Threads** in a panel on the right, with their own composer and typing line. *Auch an #kanal
  senden* also puts the reply into the conversation, where it shows that it answers a thread and
  opens it.
- **Search** (🔍, Ctrl+K or Ctrl+F, ⌘ on macOS): the app's word search over the messages the person
  may read, filtered by conversation, sender, mentions of the person, files, links and threads; a
  hit opens its conversation or thread at that message.
- **Meetings** through `meeting@1`, the provider the workspace chose (OpenMeet by default): *Jetzt
  besprechen* or *Planen* in the channel header, meeting cards with *Beitreten* in the conversation.
- **Live**: the app's `_live` stream (resumed by cursor after a drop), presence and typing through
  `_presence`, people from `_people`, all through `openbase_desktop::AppClient`.
- **The person's assistant**, docked on the right: same threads, memory and rights as on the web,
  plus tools for this window (`src/window.rs`): list and read conversations, open one, and, after
  the person agrees, send a message or start a meeting.

OpenTeams talks only to the `teams` app's own actions and data, the same ones the web app uses;
it needs the app installed in the workspace and says so when it is not.

## Layout

| Path | What |
|---|---|
| `program/` | The `openteams` crate: `lib.rs` (state per workspace), `ui.rs`, `model.rs`, `net.rs`, `window.rs`, `style.rs`. |
| `brand/` | Icons (`render.sh` draws them from the store icon). |
| `packaging/` | macOS `Info.plist`, Windows installer (WiX). |
| `sync.sh` | Puts the program into a checkout of the Openbase.one Launcher's pinned sources (`desktop/launcher/UPSTREAM`), whose workspace brings the egui, eframe and craft-ui every Openbase.one program shares, together with the Openbase crates. |
| `build.sh` | Builds one target into one package, as the desktop build machines call it (`openbase_guide("desktop")`), with the licenses inside. |

From the desktop SDK (`OPENBASE_DESKTOP_SDK`, the platform's `desktop/` folder): `crates/openbase-desktop`
(sign-in, workspaces, the app's routes, updates) and `egui/` (rail, account, assistant, updates).

## Run it

```sh
export OPENBASE_DESKTOP_SDK=$PWD/../../../desktop
./sync.sh
cd .upstream && OPENBASE_ORIGIN=http://localhost:3000 cargo run -p openteams
cargo test -p openteams
```

Without `OPENBASE_ORIGIN` the program signs in at openbase.one.
