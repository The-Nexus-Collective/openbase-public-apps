# OpenTeams

Video meetings for the workspace, like Google Meet: start one at once, create a link for later, or plan one in the calendar with invitations; colleagues join with the link or code, guests from outside with a guest link through the waiting room, callers by phone with a PIN; hosts and co-hosts admit, mute, record and end. Each meeting is a room of the OS meeting service; the app keeps who hosts it, who is invited, who asked to join, the settings and the latest recording.

OpenTeams is an official Openbase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).
