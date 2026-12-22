# Mail

Mail for every person in the workspace: read, search, sort and answer the mail of their own mailbox and of the shared mailboxes they belong to, write new mail with attachments, answer calendar invitations that come by mail, and keep a signature and a few personal preferences. Hosted mail stays in the OS mailboxes and the app keeps only each person's settings and the files they opened or attached.

In Mail settings choose Add account to open the workspace’s trusted connection
form. Choose Gmail, Microsoft or Other (IMAP/SMTP), select Mail and enter the
address. Native clients open the same settings in the browser. Confirm the
workspace before connecting. For manual setup, enter both servers. If the
outgoing server uses a different login, enter its own username and password.
Connected mail stays with the provider. Disconnecting in Settings → Mail
leaves that mail in place.

Mail is an official OpenBase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

On phones it has its own iPhone and iPad app (`ios/`) and Android app
(`android/`, Jetpack Compose, built with `android/build.sh`), and on the Mac its
own program (`desktop/`, see its README), all on the same Rust engine. On Windows
and Linux the launcher opens it in its own window.

It speaks English, German, Polish and Norwegian, in the language each person
chose in OpenBase.one, English when they chose another language or none.
Dates follow the person's own locale, British English when they chose none.
Calendar entries made from booking confirmations are written in the language
of the person adding them; reply and forward headers stay in English, as mail
convention has it.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).

Android Mail uses the saved account language for text and dates. The phone's language is the fallback before sign-in or while no preference is set.

## Mobile demo

Launch the iOS app with `--demo` or the Android activity with `--ez demo true`.
Both use sample mailboxes. Sending, responding to invitations and recognising
bookings are simulated. Reset demo in Mailboxes restores the sample mail and
settings. A restart also starts a fresh session.

To check the mobile flows, compose from Support and verify the From address.
Save a draft with only Cc, then reopen it. A recipient at `@refused.example`
simulates a delivery failure after the Undo window. The draft should reopen
with the reason visible. Try Undo after an archive or a move to Trash, then
cancel a permanent deletion in Trash. Open Invoice.pdf and check that its
page is readable. After accepting the sample invitation, reopen it to check
the time and the selected answer.

Run `cargo test --locked` in `ios/engine` for the shared engine checks after
the native build has prepared the desktop SDK.
