# OpenBuild

OpenCode's desktop app as an OpenBase.one program (ADR 0081). A person
describes what they need, and a coding agent on their own computer builds it
as apps, websites or both, tests and shows it. The person then publishes it in
OpenBase.one. Apps are built here or with a builder key (ADR 0099).

The app on the web (`src/`) only says what OpenBuild is and where to get it.
The program lives in `desktop/`:

- `sync.sh` checks out OpenCode at the tag `openbase.app.ts` names and makes
  OpenBuild's anchored edits.
- `host/` holds the bridge (Rust). It signs in through the launcher, runs one
  OpenCode server per workspace and guards it, and sends the model calls
  through the platform's model gateway.
- `plugin/` is the built-in OpenCode plugin. It starts the bridge, lists the
  workspaces as OpenCode's servers, and holds OpenBuild's strings and
  settings (technical view, account).
- `app/` holds OpenBuild's own screens, copied into OpenCode's app by the
  sync: the sign-in, the workspace rail, each workspace's apps, websites and
  bundles of them with their chats, the overview where something new starts,
  and the titlebar with the preview and publishing.
- `build.sh <macos-universal|windows-x64> <out-dir>` builds the package, with
  Node.js, the `openbase` CLI and git bundled. `universal.mjs` joins the two
  macOS builds.
- `brand/` holds the program icons (`desktop/craft-icons.sh essentials/openbuild openbuild`).

Admins may always build. Admins choose which members may build, in the same setting as hosted
building: nobody, everyone, or named groups and people.

It speaks English, German, Polish and Norwegian, in the language each person
chose in OpenBase.one. OpenBuild's own screens are complete in all four; a
few of OpenCode's strings stay English where OpenCode has no translation yet.

The OpenBuild tests workflow runs on Linux for ready pull requests that touch
the program, the pinned release or the desktop SDK. It runs the bridge tests
and the dictation and editor tests in the tree produced by `desktop/sync.sh`.
It needs no desktop packaging label. The web app's Vitest suite runs separately.

Experimental.
