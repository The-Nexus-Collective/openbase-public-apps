# Mail for the Mac

Mail's Mac program: SwiftUI (`macos/`) on the Rust engine the iPhone and iPad app runs on
(`../ios/engine`, exposed through UniFFI). The engine reads the mailboxes of every workspace of the
account as the person, joins their inboxes into one and keeps the local cache; the program only
draws what it computed.

- **One code for both apps.** `macos/Sources/OpenMail/Shared` is a link to `../ios/OpenMail/Shared`:
  the model, the mail body, the parts of the reader (the thread, the invitation, the booking card,
  the original), the list rows, the composer's state and the settings are the iPhone app's own
  files, with the few differences in `Platform.swift`. What only the Mac draws is in
  `macos/Sources/OpenMail`: the window in Mail's style with three columns, the sidebar with all
  inboxes, unread and starred mail, the sent, drafts, archive, spam and trash folders of every
  account, the workspaces and their folders and, at its foot as in Teams, you and the menu with
  the settings and signing out (`Sidebar.swift`), the list (`MessageList.swift`), the reader with
  its toolbar (`Reader.swift`) and the composer, a window of its own per mail
  (`ComposeWindow.swift`). What the window has picked and searched is in `Desk.swift`.
- **Mouse and keys.** ⌘ or ⇧ with a click picks several mails; the toolbar, the Message menu and the
  right click act on all of them. Swipe a row to the right to mark it read or unread, to the
  left to archive or delete it. ⌘N writes a new mail, ⌘R replies, ⇧⌘R replies to all, ⇧⌘F
  forwards, ⌃⌘A archives, Delete moves to the trash (and from the trash deletes for good), ⇧⌘U marks unread, ⇧⌘L stars, ⇧⌘J marks as spam, ⌥⌘↑ and ⌥⌘↓ go to the newer and the older mail, ⇧⌘N
  refreshes and ⌥⌘F searches. In the composer ⇧⌘↩ sends; files dropped on it are attached, and
  closing it keeps what was written as a draft. A click on an attachment shows it in Quick Look.
- **Words.** The iPhone app's `Localizable.strings` in English, German, Polish and Norwegian, copied
  into the program by `build.sh`. `scripts/ios/check-words.py essentials/mail/ios/OpenMail` checks
  the keys of both apps.
- **Sign-in.** The account is the one of every OpenBase.one program on the Mac: while the launcher
  runs it hands it over, otherwise the engine reads the keychain. Signing in goes through the
  system's sign-in sheet (`ASWebAuthenticationSession`), as on the phone.
- **Only the Mac.** `desktop: { program: true, targets: ['macos-universal'] }`: on Windows and Linux
  the launcher opens Mail in its own window. New mail shows as the number on the Dock icon; the
  Mac program registers no push device.

## Run it

```sh
../ios/sdk.sh
cd ../ios/engine && cargo build --lib && mkdir -p target/dev-arm64 && cp target/debug/libopenmail_engine.a target/dev-arm64/
cargo run --features bindgen --bin uniffi-bindgen -- generate --library target/debug/libopenmail_engine.dylib --language swift --out-dir /tmp/openmail-bindings
cp /tmp/openmail-bindings/openmail_engineFFI.h ../../desktop/macos/Sources/openmail_engineFFI/
mkdir -p ../../desktop/macos/Sources/OpenMail/Engine && cp /tmp/openmail-bindings/openmail_engine.swift ../../desktop/macos/Sources/OpenMail/Engine/
cd ../../desktop && OPENMAIL_ENGINE_LIB=$PWD/../ios/engine/target/dev-arm64 swift run --package-path macos OpenMail --demo
```

`--demo` (or `OPENBASE_DEMO=1`) opens sample mail of two workspaces without an account; what the
person changes stays until the program quits. `OPENMAIL_TOUR=<dir>` with `--demo` walks through all
inboxes, an open mail, a booking, an invitation, several picked mails, a shared mailbox and a reply
in its window, keeps a picture of each in `<dir>`, lists them in `tour.txt` and quits.
`OPENBASE_ORIGIN=http://localhost:3000` signs in at a local platform instead of openbase.one.

The package, as the desktop build machines build it: `OPENBASE_DESKTOP_SDK=<repo>/desktop
./build.sh macos-universal out` writes `openmail-<version>-macos-universal.dmg`.
