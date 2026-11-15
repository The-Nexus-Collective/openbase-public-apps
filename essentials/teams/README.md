# OpenTeams

Chat for the workspace: public and private channels, direct messages with one or more colleagues,
threads, mentions, reactions, files and voice or video clips, pinned and saved messages, drafts
that follow the person across devices, search and notifications. OpenTeams is an official
Openbase.one app that workspaces install from the App Store; it is built against the public SDK
like any builder's app.

## Meetings

OpenTeams keeps no meetings of its own. *Besprechung starten* in a conversation asks the
workspace's holder of `meeting@1` (normally OpenMeet, `../meet`) for a meeting and posts it into
the conversation with its join link; *Besprechung planen* does the same for a later time. Without
a meeting app the person is told to install OpenMeet.

## Data

| Collection | What |
|---|---|
| `channels` | Channels and direct messages. Public channels are read by everyone (`members:public`), the rest by their members (`rel:memberships.person`). A direct message is found again by its sorted people (`dmKey`, unique). |
| `memberships` | Who is in a channel and who manages it (`admin`). |
| `messages` | Messages, lines about the channel (`system`) and meetings (`meeting`). Replies point at their thread's first message (`parent`); that message keeps the reply count and who replied. Reactions are kept on the message, emoji → people. |
| `attachments` | The files of a message; the composer uploads into `attachments.file`, `post` takes them in. |
| `states` | Each person's read state, unread and mention counts, stars, muting and notification setting per conversation. Only the person and the app read them. |
| `drafts`, `saved` | Each person's own drafts and saved messages. |

The trigger `delivered` (as the app) counts a new message as unread for the other members and
notifies those who want to hear about it: direct messages and mentions by default, every message
for `notify: all`, nothing for `nothing`. Thread replies notify the people in the thread.

## Desktop

`desktop/` holds the native program for Mac and Windows, written in Rust with egui like the
other Openbase programs: workspace rail, conversations, threads, the composer and the person's
assistant with tools for the window. See `desktop/README.md`.

## Test

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts teams
npx tsx scripts/essentials/publish.ts --dry-run teams
```
