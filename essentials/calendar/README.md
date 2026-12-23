# Calendar

The calendar of every person in the workspace: see their own calendars and those of shared accounts in day, three-day, week, month and schedule views, plan events with repetition, guests, reminders and a video meeting, answer invitations, find times when colleagues are free, and move events by dragging. The events stay in the OS calendars (CalDAV, so phones and desktop programs see the same); the app keeps only each person's display preferences and the video meetings it created for events.

Calendar is an official OpenBase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

On phones it has its own iPhone and iPad app (`ios/`) and Android app
(`android/`, Jetpack Compose, built with `android/build.sh`), and on the Mac its
own program (`desktop/`, see its README), all on the same Rust engine
(`ios/engine`). On Windows
and Linux the launcher opens it in its own window.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).

## Planning on a phone

List shows one free interval between blocks of busy events. Tap the interval to
start a draft that fits. Day, 3 days and Week place new events on quarter hours.
Hold an editable timed event and drag it vertically to move it. On a taller
event, drag from the bottom edge to adjust its end. Check the times in the
editor, then save. Undo restores the previous schedule.

Month shows dots and the selected day's events. Search looks through the loaded
events of visible calendars by title, guest, location or calendar. Show earlier
and Show later extend the range. The editor's time zone changes how the time is
displayed, preserving the instant. When the guests' availability is known and a
guest is busy, the editor can suggest another slot within the next twelve hours.
The suggestion also accounts for busy events in the loaded calendars.

## Several workspaces on a phone

The app shows the calendars of every workspace of the account together. *Add workspace* in the
Calendars sheet signs in to one more, also under another email, and its calendars join the
others. Each calendar can be hidden there. The demo leaves *Add workspace* out.

## Mobile demo checks

Use `--demo` on iOS or the boolean `demo` launch extra on Android. Relaunching
starts a fresh sample schedule. Run the shared engine tests with `ios/sdk.sh`
and `cargo test --locked --manifest-path ios/engine/Cargo.toml`.

- Between two busy appointments, add one event shown as Free, then a second.
  Return to List after each save. The same gap should appear exactly once.
  Tap it and check the draft's start and end.
- Change a single Standup's location. Verify the surrounding occurrences retain
  their times and locations. Add a daily event and check the next day.
- Enter an invalid guest and try to save. Keep the error and input visible.
  Toggle All day twice and check the times, reminders and availability.
- Accept Quarterly review and reopen it. The attendee and Going count should agree.
- Compare the first weekday in the strip, Month and Go to date after changing
  the week start. Hide a calendar and check its events disappear from search.
