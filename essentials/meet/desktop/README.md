# Meet for the Mac and Windows

Meet's programs: SwiftUI on the Mac (`macos/`) and WinUI 3 in C# on Windows (`windows/`), both on
the Rust engine the iPhone and iPad app runs on (`../ios/engine`, exposed through UniFFI, with the
call in LiveKit's WebRTC as in Teams). The engine talks to Meet in every workspace of the account
as the person, joins their meetings into one list and runs the call; the programs only draw what
it computed. `desktop: { program: true, targets: ['macos-universal', 'windows-x64'] }`; on Linux
the launcher opens Meet in its own window.

- **One code for both apps.** `macos/Sources/OpenMeet/Shared` is a link to `../ios/OpenMeet/Shared`:
  the model, the meeting with its links, people and settings, the new-meeting, join and waiting
  sheets, the rows of the list and the call's pieces (before going in, the tiles, the people, the
  chat, the bar of a running call) are the iPhone app's own files, with the few differences in
  `Platform.swift`. What only the Mac draws is in `macos/Sources/OpenMeet`, in macOS 26's look as
  Teams and Calendar have it: the window in Finder's style with the meetings in a floating glass
  sidebar, the open meeting beside it, its name and time in the toolbar, search at the toolbar's end
  (`MainView.swift`). With no meeting selected the agenda shows live and upcoming calls, with
  actions to start, schedule or join. Search accepts titles, codes with or without dashes and
  meeting links. Calendar entries include the room instead of repeating it in the meeting list.
  Find your account and the workspaces shown (all or one alone) in a menu at the sidebar's foot
  (`Account.swift`), and the same workspaces in the View menu under ⌃⌘0 to ⌃⌘9; the call in a window
  of its own (`CallWindow.swift`): before going in the camera's picture and the microphone, speaker,
  camera and background to use, in the call the tiles or whoever speaks large, with the controls in a
  glass bar at their foot, the time and the people and chat buttons in the toolbar, and the people or
  the chat in a panel at the side.
- **Around the call.** Scheduling in one of the person's calendars with guests and repeats, and
  changing it later (`Planning.swift`). Scheduling carries the title over from New meeting, shows
  the duration and overnight end times, and lets a series end on a date or after a number of meetings.
  Recordings follow the workspace filter and include the recording date and size when available.
  Other actions include inviting colleagues, co-hosts, guests by email, dialling in,
  the calls that took place (`Manage.swift`); the recordings, to play or save (`Recordings.swift`);
  how the person joins, and for admins the apps that may transcribe (`SettingsView.swift`). The
  engine asks Meet for all of it (`../ios/engine/src/manage.rs`). Apps beside a call open in the
  browser, since their panel is the workspace's.
- **The call.** The microphone, speaker and camera picked before going in are kept for the next
  call; "As set in the system" follows the Mac's choice. The engine lists the microphones and
  speakers (`meeting_devices`), the camera comes from AVFoundation. Before joining, you can test the
  selected speaker and start a microphone meter (`AudioCheck.swift`). The meter stops when you leave
  the preview. Chat drafts stay with the call when you switch panels. The toolbar, floating window
  and sidebar identify active recording and transcription. Closing the call's window keeps
  the call going: the top of the sidebar shows it with its time, the microphone and camera, a button
  that opens it again and one to leave. ⌘D mutes, ⌘E turns the camera on or off, ⌃⌘H raises the
  hand, ⇧⌘S shares the screen; ⌘N starts a new meeting, ⇧⌘N schedules one and ⌘J joins one with its
  code. Devices change during the call too (`Devices.swift`).
- **Sharing, captions, backgrounds.** A screen or a window is picked from its picture
  (`ScreenChooser.swift`); the first time the Mac asks for the right to record the screen. Captions are
  the Mac's own speech recognition, on the Mac where it can (`Captions.swift`): each speaker's program
  writes their lines only while someone wants them and their microphone is published and unmuted.
  Speech uses the microphone selected for the call. If its name is missing or ambiguous, captions
  stop instead of using another input. The blur or picture behind the person is put
  in before a frame leaves the Mac (`Backdrop.swift`); when the person cannot be told from the room,
  the whole frame is covered. While the call's window is out of sight a small one stays over other
  programs (`MiniCall.swift`).
- **The look.** SwiftPM writes the SDK version as 14.0 into the program, and macOS then draws it in
  the look before Liquid Glass. `Package.swift` passes the linker the installed SDK's version
  (`-platform_version macos 14.0 <sdk>`); `vtool -show-build` on the binary shows it.
- **Words.** The iPhone app's `Localizable.strings` and `InfoPlist.strings` in English, German,
  Polish and Norwegian, copied into the program by `build.sh`.
  `scripts/ios/check-words.py essentials/meet/ios/OpenMeet` checks the keys of both apps.
- **Sign-in.** The account is the one of every OpenBase.one program on the Mac: while the launcher
  runs it hands it over, otherwise the engine reads the keychain. Signing in goes through the
  system's sign-in sheet (`ASWebAuthenticationSession`), as on the phone.
- **Signed.** A signed build has the hardened runtime, so `packaging/macos/OpenMeet.entitlements`
  opens the camera and the microphone.

## Run it

```sh
../ios/sdk.sh
cd ../ios/engine && cargo build --lib --features media && mkdir -p target/dev-arm64 && cp target/debug/libopenmeet_engine.a target/dev-arm64/
cargo run --features bindgen --bin uniffi-bindgen -- generate --library target/debug/libopenmeet_engine.dylib --language swift --out-dir /tmp/openmeet-bindings
cp /tmp/openmeet-bindings/openmeet_engineFFI.h ../../desktop/macos/Sources/openmeet_engineFFI/
mkdir -p ../../desktop/macos/Sources/OpenMeet/Engine && cp /tmp/openmeet-bindings/openmeet_engine.swift ../../desktop/macos/Sources/OpenMeet/Engine/
cd ../../desktop && OPENMEET_ENGINE_LIB=$PWD/../ios/engine/target/dev-arm64 swift run --package-path macos OpenMeet --demo
```

`--demo` (or `OPENBASE_DEMO=1`) opens sample meetings of two workspaces and a sample call without
an account. The Mac demo simulates camera, microphone levels, sharing, captions and recording.
The speaker test plays a real sound on the system output. Room roles, guest access, participant
counts and recording settings carry into the sample call. Simulated recordings create no files.
The Design review sample plays and saves locally from `macos/design-review.mp4`, bundled by
`build.sh`. With the development engine and bindings built as above, run
`OPENMEET_ENGINE_LIB=$PWD/../ios/engine/target/dev-arm64 swift test --package-path macos`
from this directory to check the agenda and sample media.

`OPENMEET_TOUR=<dir>` with `--demo` walks through the meetings, an open meeting, the new
join and schedule sheets, one workspace alone, the recordings, the settings and the call (before
going in, in it, with the chat, with the people, with who speaks large, choosing a screen, small, and
at the top of the sidebar once its window closed), keeps a picture of each in `<dir>`,
lists them in `tour.txt` and quits. With the right to record the screen (System Settings, Privacy &
Security) the pictures are the screen's, glass included; without it the windows draw themselves
and the glass comes out white. `OPENBASE_ORIGIN=http://localhost:3000` signs in at a
local platform instead of openbase.one.

The package, as the desktop build machines build it: `OPENBASE_DESKTOP_SDK=<repo>/desktop
./build.sh macos-universal out` writes `meet-<version>-macos-universal.dmg`.

## Windows

`windows/` is the same program for Windows, drawn in WinUI 3 the way Teams' and Calendar's Windows
apps are: the engine as `openmeet_engine.dll` with the call (`--features media`), its C# bindings
from `uniffi-bindgen-cs` (`windows/Engine`, written by `build.sh`, not kept), and the windows in
code, in Windows 11's look.

- **What it draws.** The main window on Mica with search in the title bar (`MainWindow.cs`); the
  pane at the left with a new meeting, joining with a code, scheduling and the recordings, a running
  call whose window is
  closed (its time, the microphone and camera, opening it again and leaving), the meetings and the
  calendars' video meetings by day, and you with the shown workspaces at its foot (`Sidebar.cs`);
  the open meeting beside it with going in, its link, guest link and code, who asks to come in,
  the hosts' settings, its people and what is left of its earlier calls (`RoomPane.cs`); the
  new-meeting, join and confirm dialogs (`Dialogs.cs`), scheduling (`Planning.cs`), inviting, mailing
  guests and the history (`Manage.cs`), the recordings (`Recordings.cs`) and the settings
  (`Settings.cs`). The call has a dark window of its own (`CallWindow.cs`): before going in the
  camera's picture and the microphone, speaker, camera and background to use; in the call the tiles,
  the shared screen or whoever speaks large, the captions, the controls in a panel at the foot (microphone, camera, sharing a screen or
  a window, the hand, reactions, devices, captions and layout, the moderators' recording and ending,
  leaving), and the
  people or the chat in a panel at the side, opened from the title bar. `Model.cs` is the Mac's
  `Model.swift` in C#; the camera is Windows' own (`Media.cs`) and goes to the engine as frames.
- **The call.** Closing the call's window before going in cancels it; after that it keeps the call
  going, and the camera runs only while the window shows or the call sends it. A microphone or
  speaker picked in the call stays when the engine joins again after a lost connection; "As set in
  the system" switches to the one Windows uses for calls. A shared screen shows large as the engine
  stages it (the newest), as on every other client.
- **Captions, backgrounds, the small window.** As on the Mac. Captions use Windows' installed speech
  recognizers (`Captions.cs`). WASAPI supplies audio from the selected microphone, or the default
  communications input for a system choice. The languages available depend on installed speech packs.
  When the selected input cannot be opened, local recognition stops. As on the Mac,
  the background tells the person from the room with MediaPipe's selfie segmentation on ONNX Runtime
  (`Backdrop.cs`), which `build.sh` downloads pinned by its hash; the small window shows while the
  call's window is minimised or closed (`MiniCall.cs`).
- **Keys.** As on the Mac, with Ctrl for ⌘: Ctrl+N, Ctrl+Shift+N, Ctrl+J, Ctrl+F, Ctrl+R or F5, Ctrl+Shift+0 to 9
  for the workspaces; Ctrl+D mutes, Ctrl+E turns the camera on or off, Ctrl+Shift+H raises the hand.
  The arrows, Enter and Esc go through the meetings while no field has the keys.
- **Words.** The iPhone app's `Localizable.strings`, copied beside the program
  (`Words\<language>.strings`) and read at start (`Words.cs`), in the language picked in the
  launcher for every OpenBase.one program, else Windows' own. `check-words.py` counts the C# keys
  too.
- **Sign-in.** The account of every OpenBase.one program on the computer, from the launcher's hub or
  the Windows credential store. Signing in opens the browser and comes back on a loopback port
  (`Engine.SignInWithBrowser`, the desktop SDK's sign-in).
- **Links.** The installer registers `openmeet:`, the links Calendar opens for its video meetings.
  One Meet runs at a time: a second one started with a link hands it to the first over a pipe only
  the same person can open, and quits.

`build.sh windows-x64 out` (Git Bash on Windows with the MSVC Rust toolchain, the .NET 8 SDK and
WiX 5) writes `meet-<version>-windows-x64.msi`, or a portable ZIP without WiX; the portable ZIP
registers no `openmeet:` links. The engine builds in `C:/om` unless `CARGO_TARGET_DIR` says
otherwise, as WebRTC's paths are too long for `cl.exe` deeper down. The pull request's
`desktop: build` label builds it on CI's Windows machine; a Mac cannot compile WinUI.
`meet.exe --demo` opens the sample meetings and call.
