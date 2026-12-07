# OpenMeet for the Mac

OpenMeet's Mac program: SwiftUI (`macos/`) on the Rust engine the iPhone and iPad app runs on
(`../ios/engine`, exposed through UniFFI, with the call in LiveKit's WebRTC as in OpenTeams). The
engine talks to OpenMeet in every workspace of the account as the person, joins their meetings into
one list and runs the call; the program only draws what it computed.

- **One code for both apps.** `macos/Sources/OpenMeet/Shared` is a link to `../ios/OpenMeet/Shared`:
  the model, the meeting with its links, people and settings, the new-meeting, join and waiting
  sheets, the rows of the list and the call's pieces (before going in, the tiles, the people, the
  chat, the bar of a running call) are the iPhone app's own files, with the few differences in
  `Platform.swift`. What only the Mac draws is in `macos/Sources/OpenMeet`, in macOS 26's look as
  OpenTeams and OpenCal have it: the window in Finder's style with the meetings in a floating glass
  sidebar, the open meeting beside it, its name and time in the toolbar, search at the toolbar's end
  (`MainView.swift`); you and the workspaces shown (all or one alone) in a menu at the sidebar's foot
  (`Account.swift`), and the same workspaces in the View menu under ⌃⌘0 to ⌃⌘9; the call in a window
  of its own (`CallWindow.swift`): before going in the camera's picture and the microphone, speaker
  and camera to use, in the call the tiles with the controls in a glass bar at their foot, the time
  and the people and chat buttons in the toolbar, and the people or the chat in a panel at the side.
- **The call.** The microphone, speaker and camera picked before going in are kept for the next
  call; "As set in the system" follows the Mac's choice. The engine lists the microphones and
  speakers (`meeting_devices`), the camera comes from AVFoundation. Closing the call's window keeps
  the call going: the top of the sidebar shows it with its time, the microphone and camera, a button
  that opens it again and one to leave. ⌘D mutes, ⌘E turns the camera on or off, ⌃⌘H raises the
  hand; ⌘N starts a new meeting and ⌘J joins one with its code.
- **The look.** SwiftPM writes the SDK version as 14.0 into the program, and macOS then draws it in
  the look before Liquid Glass. `Package.swift` passes the linker the installed SDK's version
  (`-platform_version macos 14.0 <sdk>`); `vtool -show-build` on the binary shows it.
- **Words.** The iPhone app's `Localizable.strings` and `InfoPlist.strings` in English, German,
  Polish and Norwegian, copied into the program by `build.sh`.
  `scripts/ios/check-words.py essentials/meet/ios/OpenMeet` checks the keys of both apps.
- **Sign-in.** The account is the one of every OpenBase.one program on the Mac: while the launcher
  runs it hands it over, otherwise the engine reads the keychain. Signing in goes through the
  system's sign-in sheet (`ASWebAuthenticationSession`), as on the phone.
- **Only the Mac.** `desktop: { program: true, targets: ['macos-universal'] }`: on Windows and Linux
  the launcher opens OpenMeet in its own window. A signed build has the hardened runtime, so
  `packaging/macos/OpenMeet.entitlements` opens the camera and the microphone.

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
an account. `OPENMEET_TOUR=<dir>` with `--demo` walks through the meetings, an open meeting, the new
and join sheets, one workspace alone and the call (before going in, in it, with the chat, with the
people, and at the top of the sidebar once its window closed), keeps a picture of each in `<dir>`,
lists them in `tour.txt` and quits. With the right to record the screen (System Settings, Privacy &
Security) the pictures are the screen's, glass included; without it the windows draw themselves
and the glass comes out white. `OPENBASE_ORIGIN=http://localhost:3000` signs in at a
local platform instead of openbase.one.

The package, as the desktop build machines build it: `OPENBASE_DESKTOP_SDK=<repo>/desktop
./build.sh macos-universal out` writes `openmeet-<version>-macos-universal.dmg`.
