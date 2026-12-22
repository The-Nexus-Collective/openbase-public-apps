# Meet

Video meetings for the workspace, like Google Meet: start one at once, create a link for later, or plan one in the calendar with invitations. The link opens in the browser in its own tab and works without an OpenBase account: colleagues who are signed in join as themselves, everyone else types a name and waits until a host lets them in. Callers join by phone with a PIN; hosts and co-hosts admit, mute, record and end. Each meeting is a room of the OS meeting service; the app keeps who hosts it, who is invited, who asked to join, the settings and the latest recording.

Meet is an official OpenBase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

On phones it has its own iPhone and iPad app (`ios/`) and Android app
(`android/`, Jetpack Compose, built with `android/build.sh`), and on the Mac its
own program (`desktop/`, see its README), all on the same Rust engine with the
call in the app. On Windows and Linux the launcher opens it in its own window.

On both phones, **New meeting** offers three choices. Start now opens a
preview. Creating a link leaves the calendar unchanged. Scheduling creates a
calendar event and sends invitations from the selected calendar. The room
shows separate links for colleagues and guests, controls for inviting
colleagues and managing co-hosts, and the latest recording and transcript
when available. The minimized call shows the camera and capture status.

The demo keeps changes in memory. Design review has a sample transcript
and no playable video. Daily stand-up starts with three people and a
waiting guest. Customer call shows the member experience.

It speaks English, German, Polish and Norwegian, in the language each person
chose in OpenBase.one, English when they chose none. Notices (invitations,
join requests, recordings) reach each recipient in their own language; an
untitled meeting's name, the guest invitation mail and the calendar link
labels are in the language of the person who makes them.

An approved app can start an audio-only transcript for a participant. Meet checks
the signed-in member is in the live call, then checks the session and membership
again when the app starts. A host can stop transcription for the rest of the call.
This gives the member no recording or moderation rights.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).
