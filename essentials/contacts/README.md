# OpenContacts

The address book of every person in the workspace: their own contacts, those of shared accounts and the workspace directory, with search, favourites, labels, a full editor, merging of duplicates, and import and export of vCard files. The contacts stay in the OS address books (CardDAV, so phones and desktop programs see the same); the app keeps only each person's favourites, labels and preferences.

OpenContacts is an official Openbase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios; `domain.md` the terms it uses.

Its tests need the platform's calendars, contacts or meeting rooms, so
`scripts/essentials/test.ts` skips them and they run on the platform when
the app is published (see the essentials README).
