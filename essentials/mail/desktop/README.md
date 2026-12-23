# Mail for the Mac and Windows

Mail's programs (`one.openbase.mail`): SwiftUI on the Mac (`macos/`) and WinUI 3 in C# on Windows
(`windows/`), both on the Rust engine the iPhone and iPad app runs on (`../ios/engine`, exposed
through UniFFI). The engine reads the mailboxes of every workspace of the account as the person,
joins their inboxes into one and keeps the local cache; the programs only draw what it computed.
`desktop: { program: true, targets: ['macos-universal', 'windows-x64'] }`; on Linux the launcher
opens Mail in its own window. The programs register no push device.

- **One code for both apps.** `macos/Sources/OpenMail/Shared` is a link to `../ios/OpenMail/Shared`:
  the model, the mail body, the parts of the reader (the thread, the invitation, the booking card,
  the original), the list rows, the composer's state and the settings are the iPhone app's own
  files, with the few differences in `Platform.swift`. What only the Mac draws is in
  `macos/Sources/OpenMail`: the window in Mail's style with three columns, the sidebar with the
  inbox, unread and starred mail, the sent, drafts, archive, spam and trash folders of every
  account, the workspaces and their folders and, at its foot as in Teams, you and the menu that
  switches and adds workspaces and holds the settings and signing out (`Sidebar.swift`), the list (`MessageList.swift`), the reader with
  its toolbar (`Reader.swift`) and the composer, a window of its own per mail
  (`ComposeWindow.swift`). What the window has picked and searched is in `Desk.swift`.
- **Workspaces.** Mail opens on one workspace: the inbox, the folders, the counts, the search and
  the first sender are that workspace's alone, and a number beside your name counts unread mail in
  the others. The menu at the sidebar's foot (or ⌘1 to ⌘9) brings another to the front; *All
  workspaces* (⌘0), last in the menu, shows the mail of all together, its first list then *All
  inboxes*. Until the person picks, the first workspace with mail is in front. The choice is kept
  for the next start and is Mail's own; other OpenBase.one programs keep theirs. *Add workspace*
  signs in to one more, as anyone, while the others stay, and comes to the front unless all show.
  With one in front *Sign out of …* leaves just that one. The engine does all of it
  (`Engine.select_workspace`, `add_workspace_url`, `sign_out_of`), the same in every app.
- **Selecting and filing.** With one message open, the toolbar, Message menu and keys act on that
  message, including a reply from another folder. A right click or swipe on a row acts on the
  conversation in the list. ⌘ or ⇧ with a click selects several rows for bulk actions. Swipe right
  to mark read or unread, left to archive or trash. ⌃⌘A archives, Delete moves to Trash, ⇧⌘U
  marks unread, ⇧⌘L stars and ⇧⌘J marks as spam. Permanent deletion asks for confirmation.
  Undo reverses moves when the server returns the new message numbers. Filing continues with
  another message in the same row, then the next older row or the previous one.
- **Reading and searching.** ⌥⌘↑ and ⌥⌘↓ go to the newer and older conversations. ⇧⌘N refreshes.
  ⌥⌘F opens search. Refine results by sender, recipient, folder or local calendar date within
  the returned matches. Selecting a folder clears the search. Click To to see copyable addresses.
  Click an attachment for Quick Look or its download button for Save As. ⌘P prints the message text.
- **Writing.** ⌘N starts with the selected mailbox's sender and signature. For a read-only mailbox
  choose a sender first. ⌘R replies, ⇧⌘R replies to all and ⇧⌘F forwards. Separate addresses with
  commas or semicolons. Use the arrow keys and Return to pick a suggestion. The composer checks
  addresses, offers inline Markdown formatting and a preview, and accepts dropped files. ⇧⌘↩
  sends. Closing the window keeps the draft.
- **Words.** The iPhone app's `Localizable.strings` in English, German, Polish and Norwegian, copied
  into the program by `build.sh`. `scripts/ios/check-words.py essentials/mail/ios/OpenMail` checks
  the keys of both apps.
- **Sign-in.** The account is the one of every OpenBase.one program on the Mac: while the launcher
  runs it hands it over, otherwise the engine reads the keychain. Signing in goes through the
  system's sign-in sheet (`ASWebAuthenticationSession`), as on the phone.
- **New mail** shows as the number on the Dock icon, counting every workspace.

## Run it

```sh
../ios/sdk.sh
cd ../ios/engine && cargo build --lib && mkdir -p target/dev-arm64 && cp target/debug/libopenmail_engine.a target/dev-arm64/
cargo run --features bindgen --bin uniffi-bindgen -- generate --library target/debug/libopenmail_engine.dylib --language swift --out-dir /tmp/openmail-bindings
cp /tmp/openmail-bindings/openmail_engineFFI.h ../../desktop/macos/Sources/openmail_engineFFI/
mkdir -p ../../desktop/macos/Sources/OpenMail/Engine && cp /tmp/openmail-bindings/openmail_engine.swift ../../desktop/macos/Sources/OpenMail/Engine/
cd ../../desktop && export OPENMAIL_ENGINE_LIB=$PWD/../ios/engine/target/dev-arm64
swift test --package-path macos
swift run --package-path macos OpenMail --demo
```

`--demo` (or `OPENBASE_DEMO=1`) opens sample mail of two workspaces without an account. Changes
last until the program quits. The sample itinerary needs no AI access. Search excludes Spam and Trash.
`OPENMAIL_TOUR=<dir>` with `--demo` walks through the inbox, an open mail, a booking, an invitation,
several picked mails, a shared mailbox, a reply in its window and all workspaces together, keeps a
picture of each in `<dir>`, lists them in `tour.txt` and quits.
`OPENBASE_ORIGIN=http://localhost:3000` signs in at a local platform instead of openbase.one.

The package, as the desktop build machines build it: `OPENBASE_DESKTOP_SDK=<repo>/desktop
./build.sh macos-universal out` writes `mail-<version>-macos-universal.dmg`.

## Windows

`windows/` is the same program for Windows, drawn in WinUI 3 the way Calendar's Windows app is
(`essentials/calendar/desktop/windows`): the engine as `openmail_engine.dll`, its C# bindings from
`uniffi-bindgen-cs` (`windows/Engine`, written by `build.sh`, not kept), and the window in code.

- **What it draws.** The title bar on Mica with the search in its middle; the folders on Mica
  with New mail on top, the joined lists, each workspace's accounts and folders and you at the
  foot, whose menu shows one workspace or all together, adds one and opens the settings
  (`Sidebar.cs`); the list on its grey layer, grouped by day, with Select and Filter (`MessageList.cs`); the open mail
  on white paper with its command bar, the conversation, the invitation, the booking card
  (`Bookings.cs`) and the attachments (`Reader.cs`); the original, Save to Drive and the settings
  (`Sheets.cs`); and the composer, a window of its own per mail (`ComposeWindow.cs`,
  `ComposerState.cs`). `Model.cs` is the Mac's `Model.swift` and `Desk.swift` in C#.
- **The mail body.** `MailBody.cs` shows it in WebView2 as safely as the Mac's WKWebView: no
  scripts of the mail's own, a content security policy, the page served from a name that does not
  resolve, nothing loaded from the network unless the person shows the images, and no
  navigation, frames, new windows, downloads or permissions. Links open in the browser. Opened
  attachments carry the mark of the web, so Windows treats them as downloaded; one that cannot be
  marked shows in Explorer instead of opening.
- **Mouse and keys.** As on the Mac, with Ctrl for ⌘: Ctrl or Shift with a click picks several
  mails; on a touch screen a swipe to the right marks read or unread, to the left archives or
  deletes. Ctrl+N writes, Ctrl+R replies, Ctrl+Shift+R replies to all, Ctrl+Shift+F forwards,
  Ctrl+Shift+A archives, Delete moves to the trash, Ctrl+Shift+U marks unread, Ctrl+Shift+L stars,
  Ctrl+Shift+J marks as spam, Alt+↑ and Alt+↓ go to the newer and the older mail, Ctrl+Shift+N or
  F5 refreshes, Ctrl+F or Ctrl+E searches, Ctrl+1 to 3 show the inbox, unread and starred
  mail, Ctrl+, opens the settings. In the composer Ctrl+Enter sends and Ctrl+W closes, keeping a
  draft; files dropped on it are attached. The window's title counts the unread mail, where the
  Mac shows it on the Dock.
- **Words.** The iPhone app's `Localizable.strings`, copied beside the program
  (`Words\<language>.strings`) and read at start (`Words.cs`), in the language picked in the
  launcher for every OpenBase.one program, else Windows' own. `check-words.py` counts the C# keys
  too.
- **Sign-in.** The account of every OpenBase.one program on the computer, from the launcher's hub or
  the Windows credential store. Signing in opens the browser and comes back on a loopback port
  (`Engine.SignInWithBrowser`, the desktop SDK's sign-in; `Engine.AddWorkspaceWithBrowser` for one
  more workspace). Signing out closes every composer
  without keeping or sending what was written.

`build.sh windows-x64 out` (Git Bash on Windows with the MSVC Rust toolchain, the .NET 8 SDK and
WiX 5) writes `mail-<version>-windows-x64.msi`, or a portable ZIP without WiX. The pull request's
`desktop: build` label builds it on CI's Windows machine; a Mac cannot compile WinUI.
`mail.exe --demo` opens the sample mail.
