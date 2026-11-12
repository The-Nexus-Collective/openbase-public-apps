# OpenMail

Mail for every person in the workspace: read, search, sort and answer the mail of their own mailbox and of the shared mailboxes they belong to, write new mail with attachments, answer calendar invitations that come by mail, and keep a signature and a few personal preferences. The mail itself stays in the OS mailboxes; the app keeps only each person's settings and the files they opened or attached.

OpenMail is an official Openbase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).
