# OpenTeams

Chat for the workspace: public and private channels, direct messages with one or more colleagues,
threads, mentions, reactions, files and voice or video clips, pinned and saved messages, drafts
that follow the person across devices, search with filters, an activity view and notifications. OpenTeams is an official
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
| `channels` | Channels and direct messages. Public channels are read by everyone (`members:public`), the rest by their members (`rel:memberships.person`). A direct message is found again by its sorted people (`dmKey`, unique). A `mandatory` channel has everyone in the workspace as a member: only workspace admins set it (`setMandatory`, which makes it public and adds everyone), people who come later are added by `joinMandatory` when the web app or the desktop program starts, and nobody leaves, is removed or archives it while it is set. |
| `memberships` | Who is in a channel and who manages it (`admin`). |
| `messages` | Messages, lines about the channel (`system`) and meetings (`meeting`). Replies point at their thread's first message (`parent`); that message keeps the reply count and who replied. Reactions are kept on the message, reaction → people; a reaction is an emoji or up to 24 characters. A reply also sent to the conversation (`alsoInChannel`) gets a top-level copy (`echo` → the reply, `echoRoot` → its thread) that changes and goes with it. `hasLink` and `inThread` serve the search filters; `links` keeps the previews by web address, `bot` the name of the integration that posted. |
| `attachments` | The files of a message (`message`) or of a draft (`draft`); the composer uploads into `attachments.file`. `setDraftFiles` keeps the files of the person's draft, so they survive a reload and follow to other devices; `channel` and `thread` return them as `draftFiles`, and `post` moves those rows to the message instead of copying them. Access is inherited from whichever of the two is set; a draft holding files is not deleted directly (`onDelete: restrict`). |
| `states` | Each person's read state, unread and mention counts, stars, muting and notification setting per conversation. Only the person and the app read them. |
| `drafts`, `saved` | Each person's own drafts and saved messages. The web app writes the text of a draft directly with the version it last saw (`expectedVersion`), so a device showing an older draft does not overwrite a newer one. |

The trigger `delivered` (as the app) counts a new message as unread for the other members and
notifies those who want to hear about it: every message of a direct message and mentions in
channels by default, every message for `notify: all`, nothing for `nothing`. Thread replies notify
the people in the thread; the copy of a reply sent to the conversation counts as unread but does
not notify again. Notifications of a conversation share the group `channel:<id>`; opening the
conversation reads them, and the *Aktivität* page lists them with the bell's unread count.

The triggers `previewed` and `repreviewed` read up to three web addresses of a new or changed
message once with `ctx.web.read` (service `web`) and keep title, a short description and the site.
Reading costs per page, like any web read of the workspace.

## Integrations

Channel admins connect an integration in the channel details: OpenTeams creates an OS hook
(`ctx.hooks.create`) whose secret address is shown once. Other services post to it, as text, JSON
with `text`, or Slack-style `blocks` and `attachments`; the action `incoming` turns that into a
message under the integration's name, written in the name of the admin who connected it. It stops
when the integration is disconnected or the channel archived.

## Desktop

`desktop/` holds the native program for Mac and Windows, written in Rust with egui like the
other Openbase programs: workspace rail, conversations, threads, the composer and the person's
assistant with tools for the window. See `desktop/README.md`.

## Test

`tests/perf.test.ts` measures posting, the sidebar, a window of the newest messages and search
against generous budgets and logs the p95 values (on the local harness about 13, 5, 5 and 19 ms).

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts teams
npx tsx scripts/essentials/publish.ts --dry-run teams
```
