# Calendar for the Mac

Calendar's Mac program (`one.openbase.calendar`): SwiftUI (`macos/`) on the Rust engine the iPhone and iPad app runs on
(`../ios/engine`, exposed through UniFFI). The engine talks to Calendar in every workspace of the
account as the person, joins their calendars into one view and keeps the local cache; the program
only draws what it computed.

- **One code for both apps.** `macos/Sources/Calendar/Shared` is a link to `../ios/Calendar/Shared`:
  the model, the event, the editor, the calendar rows and the settings are the iPhone app's own
  files, with the few differences in `Platform.swift`. What only the Mac draws is in
  `macos/Sources/Calendar`: the window in Finder's style, the sidebar a floating panel with the
  month, the calendars and, at its foot as in Teams, you and the shown workspaces, whose menu
  picks all workspaces or one alone (`Account.swift`), the day and week as columns of hours (`TimeGrid.swift`), the month (`MonthGrid.swift`), the open event in the
  inspector (`Inspector.swift`) and the new-event popover (`QuickEditor.swift`).
- **Mouse and keys.** Drag down a free column, or double-click it, to make an event in the
  popover; in the month a day's + adds one at nine and a double click one for the whole day, and
  the date opens the day. Drag an event to move it, or its lower edge to change its end, in quarter
  hours; a repeating one asks which occurrences. The arrows go through the events, Return edits,
  Delete asks to remove, ⌘D duplicates, ⌘Z undoes the last change and ⌘F searches the loaded
  weeks.
- **Words.** `build.sh` copies the shared iPhone `Localizable.strings` and the Mac's own
  `packaging/macos/<language>.lproj/InfoPlist.strings` into the bundle for English, German, Polish
  and Norwegian. Finder shows the localized name while iOS uses the App Store name.
  `scripts/ios/check-words.py essentials/calendar/ios/Calendar` checks the shared strings.
- **Sign-in.** The account is the one of every OpenBase.one program on the Mac: while the launcher
  runs it hands it over, otherwise the engine reads the keychain. Signing in goes through the
  system's sign-in sheet (`ASWebAuthenticationSession`), as on the phone.
- **Only the Mac.** `desktop: { program: true, targets: ['macos-universal'] }`: on Windows and Linux
  the launcher opens Calendar in its own window.

## Run it

```sh
../ios/sdk.sh
cd ../ios/engine && cargo build --lib && mkdir -p target/dev-arm64 && cp target/debug/libcalendar_engine.a target/dev-arm64/
cargo run --features bindgen --bin uniffi-bindgen -- generate --library target/debug/libcalendar_engine.dylib --language swift --out-dir /tmp/calendar-bindings
cp /tmp/calendar-bindings/calendar_engineFFI.h ../../desktop/macos/Sources/calendar_engineFFI/
mkdir -p ../../desktop/macos/Sources/Calendar/Engine && cp /tmp/calendar-bindings/calendar_engine.swift ../../desktop/macos/Sources/Calendar/Engine/
cd ../../desktop && CALENDAR_ENGINE_LIB=$PWD/../ios/engine/target/dev-arm64 swift run --package-path macos Calendar --demo
```

`--demo` (or `OPENBASE_DEMO=1`) opens sample calendars of two workspaces without an account; what
the person changes stays until the program quits. `CALENDAR_TOUR=<dir>` with `--demo` walks through
the week, the month, the day, an open event, the editor, the account popover, one workspace
alone and the new-event popover, keeps a picture of each in `<dir>`,
lists them in `tour.txt` and quits. `OPENBASE_ORIGIN=http://localhost:3000` signs in at a local
platform instead of openbase.one.

The package, as the desktop build machines build it: `OPENBASE_DESKTOP_SDK=<repo>/desktop
./build.sh macos-universal out` writes `calendar-<version>-macos-universal.dmg`.
