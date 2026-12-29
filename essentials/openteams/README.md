# Teams

Chat for the workspace: public and private channels, direct messages with one or more colleagues,
threads, mentions, reactions, files and voice or video clips, pinned and saved messages, drafts
that follow the person across devices, search with filters, an activity view and notifications. Teams is an official
OpenBase.one app that workspaces install from the App Store; it is built against the public SDK
like any builder's app.

It speaks English, German, Polish and Norwegian, in the language each person chose in
OpenBase.one, English when they chose another language or none; dates follow the person's own
locale, British English when they chose none. Lines about a channel ("Anna changed the topic",
"Anna added Ben", "The app “X” joined") are kept as what happened (`event`) next to an English
text, so on the web each reader sees them in their own language, and on the Mac and the iPhone in
the program's language (the engine's `system.rs` keeps the same words); lines written before keep
the text they were stored with. Message notifications reach each recipient in their own language, and
a Slack app form's required-field error and the note that a command did not arrive are in the
language of the person they are for.

A click on someone's picture, name or mention in a conversation opens their profile in a panel
at the right: their picture, their role in the workspace, how they are reachable, the status
they wrote, and *Message*, which opens the direct conversation with them. Everyone has a
conversation with oneself among their direct messages from the first start, for notes, drafts and
files to keep, as in Slack; *Message* on one's own profile and picking only oneself in a new direct
message open it too.

## Huddles

Every conversation has a huddle: the meeting room of its `channels` record (`services:
['meetings']`), so whoever may read the conversation joins it and whoever may write it
moderates. The headphones in the header open `/h/:id`, which joins at once with the microphone on
and the camera off; going elsewhere keeps the call in the shell's corner window. The meeting
triggers (`huddleStarted`, `huddleJoined`, `huddleLeft`, `huddleEnded`) write who of the workspace
is in it into `channels.huddle`, read from the room itself, so the header shows their faces and
*Join*, and the sidebar a marker. Each huddle also has one line in the conversation (`messages.huddle`
naming the room's meeting, unique): "Anna started a huddle", written by `huddleStarted` or, as the
room usually starts before anyone's join is kept, the first `huddleJoined`; `huddleEnded` turns it,
as in Slack, into who was in it and how long it lasted, from the room's attendance ("Anna and Ben
were in the huddle for 12 min"), and writes it then if the start was missed. As in Slack, the
huddle's chat is the thread of that line: while the huddle goes on, `channels.huddleThread` names
the line, and the call's chat button opens it on every platform (on the web `<Meeting onChat>`,
with the call in the shell's corner window; on the Mac and the phone the engine's
`open_huddle_thread`). Changed in place when the huddle ends, the line keeps its thread, so what
was written stays in the conversation. Nothing else of the call is kept.

A huddle in a direct message between two rings the other person, as Slack rings. The triggers
keep the huddle running now on the channel (`huddleSession`, `huddleBy`, `huddleAt`, cleared when
it ends), and the sidebar row of the person it rings carries `ring` (the session, who calls and
since when) while they are not in it, have not answered it with *Not now* and the
conversation is not muted or set to nothing; channels and groups never ring. The desktop program
and the phone ring for `RING_SECONDS` (30) from first seeing it, in front of everything with a
ringtone, *Join* and *Not now*, as Slack's invite does, and not while the person is busy.
*Not now* (`dismissHuddle`, kept in `states.huddleDismissed`) stops the ring on all their devices
and tells nobody; the huddle stays to join from the conversation. While no app is open, the start reaches the person's devices as a
call notification (`huddle:<session>`, `call: true`), which their status keeps quiet as any other. On
the iPhone it rings with the system's call screen (`ios/OpenTeams/Calls.swift`, PushKit and
CallKit), also locked: *Accept* goes into the huddle (`answer_call`), *Decline* is *Not now*
(`decline_call`). The trigger withdraws it once the person is in the huddle or it ended, and
`dismissHuddle` withdraws it for them, so it stops ringing on every phone. On Android it rings
with the system's call style, on the full screen while locked (`android/…/Push.kt`, Firebase). The web app rings
with the shell's notice and *Join*: the shell gives an app neither more buttons in a notice nor
sound.

## Meetings

Planned meetings are not Teams' own. *Start meeting* in a conversation asks the
workspace's holder of `meeting@1` (normally Meet, `../meet`) for a meeting and posts it into
the conversation with its join link; *Schedule meeting* does the same for a later time. Without
a meeting app the person is told to install Meet.

## Data

| Collection | What |
|---|---|
| `channels` | Channels and direct messages. Public channels are read by everyone (`members:public`), the rest by their members (`rel:memberships.person`). A direct message is found again by its sorted people (`dmKey`, unique). A `mandatory` channel has everyone in the workspace as a member: only workspace admins set it (`setMandatory`, which makes it public and adds everyone), people who come later are added by `joinMandatory` when the web app or the desktop program starts (which also makes the person's own direct message), and nobody leaves, is removed or archives it while it is set. `huddle` holds who is in its huddle now, `huddleThread` the line of the one going on, whose thread is its chat. |
| `memberships` | Who is in a channel and who manages it (`admin`). |
| `messages` | Messages, lines about the channel (`system`, with what happened in `event`) and meetings (`meeting`). Replies point at their thread's first message (`parent`); that message keeps the reply count and who replied. Reactions are kept on the message, reaction → people; a reaction is an emoji or up to 24 characters. A reply also sent to the conversation (`alsoInChannel`) gets a top-level copy (`echo` → the reply, `echoRoot` → its thread) that changes and goes with it. `followers` on a thread's first message are the people its replies reach beyond its author: who replied and who was mentioned in it (at most 200). `hasLink` and `inThread` serve the search filters; `links` keeps the previews by web address, `bot` the name of the integration that posted, `from` the Slack name of an imported author without an account here. |
| `attachments` | The files of a message (`message`) or of a draft (`draft`); the composer uploads into `attachments.file`. `setDraftFiles` keeps the files of the person's draft, so they survive a reload and follow to other devices; `channel` and `thread` return them as `draftFiles`, and `post` moves those rows to the message instead of copying them. Access is inherited from whichever of the two is set; a draft holding files is not deleted directly (`onDelete: restrict`). |
| `states` | Each person's read state, how many of the messages and mentions the `unread` journal counted for them they have read, stars, muting and notification setting per conversation. Only the person and the app read them. |
| `threadReads` | How many of the replies counted for a person in a thread they have read. Reading keeps that number instead of taking the open ones off the `unread` journal, so two devices reading at once count nothing twice. |
| `drafts`, `saved` | Each person's own drafts and saved messages. The web app writes the text of a draft directly with the version it last saw (`expectedVersion`), so a device showing an older draft does not overwrite a newer one. |
| `imports` | A workspace admin's Slack imports: the uploaded export (until the import is done), how far it got and what came over. Only the admin who started one reads it. |
| `importPeople` | One record per person of an import's export: who they are here or what happens with their messages, what they wrote, and for someone kept under their Slack name the channels and reactions (at most 300 and 1,000) that move to them once named. One record each, so an export of any number of people fits; imports started before kept them on the import and move them on the admin's next change. |

The trigger `delivered` (as the app) counts a new message as unread for the other members and
notifies those who want to hear about it: every message of a direct message and mentions in
channels by default, every message for `notify: all`, nothing for `nothing`. Thread replies notify
the people in the thread; the copy of a reply sent to the conversation counts as unread but does
not notify again. Notifications of a conversation share the group `channel:<id>`; opening the
conversation reads them, and the *Activity* page lists them with the bell's unread count.

*Threads* lists the threads a person follows, the one with the newest reply first, each with the
message it answers and its newest replies (action `threads`). A reply counts as unread for the
followers in the journal `unread` (`replies`, with its `thread`), apart from the conversation's own
count; opening the thread reads it, and *Mark all as read* reads them all (`readThreads`). *Saved*
lists the messages a person saved from their menu, the last saved first (`savedMessages`). The
desktop programs and the phone apps show both lists too, through the shared engine.

The triggers `previewed` and `repreviewed` read up to three web addresses of a new or changed
message once with `ctx.web.read` (service `web`) and keep title, a short description and the site.
Reading costs per page, like any web read of the workspace.

## Integrations

Channel admins connect an integration in the channel details or on the page Webhooks (`/webhooks`), which
lists those of every channel the person is in. Workspace admins can connect an integration to any active
public channel without joining it and to private channels they belong to. Workspace admins can see
and disconnect all webhooks. Private channels they do not belong to stay unnamed. To connect an
integration, Teams creates an OS hook (`ctx.hooks.create`) whose secret address is shown once.
Other services post to it, as text, JSON
with `text`, or Slack-style `blocks` and `attachments`; the action `incoming` turns that into a
message under the integration's own name. The Webhooks page records who connected it. Delivery stops
when the integration is disconnected or the channel archived.

## Import from Slack

Workspace admins open *Import from Slack* from the menu of the channel list and upload the
ZIP export of a Slack workspace (up to 25 MB). `startSlackImport` reads `users.json`,
`channels.json`, `groups.json`, `mpims.json` and `dms.json` and matches the people by e-mail
address (`ctx.people.byEmail`, admins only), and counts who wrote how many messages where. It
lists only people the export refers to: authors, reactions and mentions, members and creators of
conversations while their Slack account is active, and anyone matched here. Deactivated accounts
that were only members are left out; Slack keeps hundreds of erased ones (`deactivateduser…`) in
default channels, and nothing of theirs would come over. The admin can pick another person for anyone before starting (`setImportPerson`). Everyone without an
account who wrote messages needs a decision first: the screen lists them with their counts, copies
their addresses for an invitation, matches again after it (`rematchImportPeople`), or keeps or
leaves out their messages (`decideImportPerson`); `runSlackImport` refuses until each has one.
`runSlackImport` then brings over up to 1,000 messages or 10 seconds' worth per call, stopping
inside a large channel and going on there next call (`step`, `stepMessages`), until it is done, through the OS import (`collection.import`): channels, private channels, direct
messages, threads, reactions, mentions and edits keep their Slack authors and times, and the
history of each record says it was imported and by whom. Messages of people kept under their
Slack name are kept under the admin with that name (`from`) and their Slack id (`fromSlack`),
their reactions apart (`slackReactions`); bot posts keep the bot's name. Left out messages stay
behind, a thread they started stays as a removed message. After the import the admin can still
name a person here for someone kept under their Slack name (`assignImportPerson`); the timer
trigger `relinked` then moves their messages, reactions and channels to that person in batches.
Lines about joins and topic changes stay behind. A private conversation without anyone who has
an account here is left out. Ids follow from the Slack ids, so running an export again skips what
is already here; a channel name that is taken gets `-slack` after it. When it is done the export
is removed.

The export holds no files, only their addresses at `https://files.slack.com` with the export's
token. Messages note each file by name; the addresses wait in `importFiles`, which only the
importing admin and the app read. After the import the admin asks for the origin
(`requestSlackFiles`, approved under Admin, Outgoing requests) and starts `fetchSlackFiles`; the
timer trigger `fetchedFiles` then fetches ten per run, three messages at a time, with `ctx.http.download` straight into
`attachments.file`, replaces the note with the attachment, and pauses when the app's request rate
is reached. Files Slack no longer gives, or answers with a redirect to a login page, stay a note.

## Slack apps

Apps built for Slack in HTTP mode (Bolt, `@slack/web-api` or plain HTTP) work with Teams
without a code change: only their Slack API address and their addresses for events, commands and
clicks change. Workspace admins add one under *Apps* from its manifest (YAML or JSON) and signing
secret (`addSlackApp`); the bot token is a server key of the app (`ctx.apiKeys`) and is shown once,
the secret sits in `slackSecrets`, which only admins and the app read, and the addresses wait for
approval under Admin, Outgoing requests. Socket Mode is refused: an isolate has no outbound
connection that stays open.

- **Ids.** Channels, people, apps and messages get fixed Slack ids (`slackId`, `ts`, `slackUsers`),
  so ids the app stored stay valid and an import keeps the ids of the Slack workspace.
- **Web API.** The endpoint route `slack` (`defineEndpoint`, `server/slack-api.ts`) takes Slack's
  method names, JSON or form bodies and answers `{ ok, error }` as Slack does; scopes from the
  manifest are checked. An app reads and writes only in conversations a member invited it to
  (`/invite <App>`, `inviteSlackApp`, `appChannels`). Its messages carry its name (`bot`, `app`)
  and Block Kit (`blocks`).
- **Events.** Triggers turn messages, reactions, joins and new channels into Slack envelopes
  (`slackDeliveries`), sign them with v0 and send them with `ctx.http.fetch`; an address that
  does not take one gets three more tries by timer, and admins see why.
- **Commands, clicks and forms.** `slackCommand`, `slackAction`, `slackSubmitView` and
  `slackCloseView` record what a person did (`slackInteractions`); a trigger sends it signed with a
  `response_url` (an OS hook, `slackRespond`) and a `trigger_id` the app opens a form with
  (`views.open`, `views.push`, `views.update`, `slackViews`). Answers only one person sees are
  `ephemerals`. The web app shows an app's controls in the message menu and its forms as dialogs;
  the desktop programs and iOS draw them natively through the engine.

`tests/slack-bolt.test.ts` runs a real Bolt app against Teams: it gets an `app_mention`,
answers with `say`, answers a command with `respond` and opens a form with `views.open`.

## Apps of the workspace

Other OpenBase.one apps of the workspace post into channels through two contracts Teams
defines and holds (ADR 0006), aligned with Slack's Web API and run by the same code:

| Contract action | As in Slack | Server action |
|---|---|---|
| `chat-channel@1` `list` | `conversations.list`: the channels the app was added to (`channels:read`) | `chatChannels` |
| `chat-message@1` `post` | `chat.postMessage`, text in mrkdwn, `thread` for a reply (`chat:write`) | `chatPost` |
| `chat-message@1` `update`, `delete` | `chat.update`, `chat.delete`, only its own messages | `chatUpdate`, `chatDelete` |

Every action is marked `apps: true` and takes two kinds of callers: a person, through the same code
as Teams' own post, edit and delete with their Teams rights, and an app acting as itself
(`ctx.user.app`), through the Slack Web API code. Such an app is a `slackApps` record with `openbaseApp` set and no token. `openbaseApp` is an apps field that both held contracts name as `callers`, so the platform lets only added apps through (closed by default); Teams then checks scopes, channels and switched-off itself.
The Apps page lists the apps of the workspace that ask for the contracts (`openbaseAppRequests`,
from `ctx.apps.list()`); a workspace admin allows one with scopes (`addOpenbaseApp`), members add
it to channels as any Slack app, and switching it off or removing it works the same way. Its
messages carry its name.

## Desktop

`desktop/` holds the native program for Mac and Windows, one Rust engine drawn in SwiftUI and
AppKit on the Mac and WinUI 3 on Windows: workspaces, conversations, threads, the composer and
the person's assistant with tools for the window. `ios/` holds the iPhone and iPad app on the same
engine, built with its own `ios/build.sh`, and `android/` the Android app (Jetpack Compose), built
with `android/build.sh`. See `desktop/README.md`.

## Test

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts teams
npx tsx scripts/essentials/publish.ts --dry-run teams
```
