# OpenCal

The calendar of every person in the workspace: see their own calendars and those of shared accounts in day, three-day, week, month and schedule views, plan events with repetition, guests, reminders and a video meeting, answer invitations, find times when colleagues are free, and move events by dragging. The events stay in the OS calendars (CalDAV, so phones and desktop programs see the same); the app keeps only each person's display preferences and the video meetings it created for events.

OpenCal is an official Openbase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).
