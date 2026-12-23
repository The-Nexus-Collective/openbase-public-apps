# Domain

Design version 2, status: confirmed.

Chat for the workspace, like Slack: public and private channels, direct messages with one or more colleagues, threads, mentions, reactions, files, pinned and saved messages, search with filters, an activity view and notifications, with unread state per person. Thread replies can also be sent to the conversation, messages can be quoted, web addresses get a preview, and integrations of other services post into channels through a secret address. Every conversation has a huddle, a call with the microphone on and the camera off that people start after checking their microphone, camera and speaker, join in one click once it runs, and that keeps running while they read elsewhere; the header and the sidebar show who is in it. A planned meeting for a conversation comes from the workspace’s meeting app (Meet, through the meeting@1 format) and is posted with its link. The app keeps channels, members, messages with their attachments, each person’s read state and settings, a journal of unread messages and mentions per person and conversation, drafts and saved messages. A workspace admin can bring a Slack workspace over from its export. Apps built for Slack work with it when an admin adds them from their manifest and approves their addresses: they call its Slack Web API with their bot token, get the events of the conversations they were added to, answer slash commands, put buttons, menus and forms into messages, and answer a person alone.

## Rules

- **R1** A public channel is found and joined by everyone in the workspace; whoever writes in it becomes a member.
  - Enforced by: channels.access, browse, joinChannel, post
- **R2** A private channel and its messages, files and members are seen only by its members; members add others.
  - Enforced by: channels.access, messages.access, attachments.access, addMembers
- **R3** A direct message belongs to the people in it; the same people always meet in the same conversation.
  - Enforced by: channels.unique, openDirect
- **R4** Messages from others count as unread for each member until they have seen them; the person’s own messages never do.
  - Enforced by: read, sidebar, post, unread.journal
- **R5** A mention, a direct message or a mention of the whole channel (`@channel`, `@everyone`; `@here` only for the members online when it is sent) counts separately and notifies the person, unless they turned notifications off; without a setting of their own people hear about every direct message and about mentions in channels.
  - Enforced by: messages.mentions, post, settings, sidebar
- **R6** A reply goes into the thread of the message it answers, one level deep; the message shows how many replies it has and who wrote them, and the channel is not counted as unread for it.
  - Enforced by: post, thread, extras, messages.parent
- **R7** Only the author changes the text of a message; the author or a channel admin deletes it, and a message with replies leaves a note so the thread stays.
  - Enforced by: editMessage, deleteMessage
- **R8** Each person reacts once per reaction to a message, an emoji or a few words on one line, and can take it back.
  - Enforced by: react
- **R9** Pinned messages are for every member; saved messages are the person’s own, listed with their text, author and conversation while the person may read them.
  - Enforced by: pinMessage, saveMessage, savedMessages, saved.access
- **R10** Read state, stars, muting and notification settings are each person’s own; a muted conversation is not counted in the totals.
  - Enforced by: states.access, settings, sidebar
- **R11** An archived channel stays to read and search but takes no new messages until an admin brings it back; only admins rename it or change who finds it, any member its topic.
  - Enforced by: archiveChannel, updateChannel, post
- **R12** Channel admins remove members and name other admins; a channel keeps at least one admin.
  - Enforced by: removeMember, leaveChannel
- **R13** A meeting for a conversation comes from the workspace’s meeting app and is posted into the conversation with its link; without a meeting app the person is told to install one.
  - Enforced by: startMeeting
- **R14** Files sent with a message are seen by whoever reads the message.
  - Enforced by: post, attachments.access
- **R15** Search finds messages only in conversations the person may read.
  - Enforced by: messages.access, messages.text
- **R16** A thread reply can also be sent to the conversation; the copy there shows the reply, changes and disappears with it, and does not notify a second time.
  - Enforced by: post, editMessage, deleteMessage, messages.echo
- **R17** Messages with a web address, with files or in a thread can be found by that, by author and by conversation, also without a search word.
  - Enforced by: post, editMessage, messages.hasLink, messages.inThread, messages.access
- **R18** Web addresses in a message are read once in the background for a title, a short description and the site; a page that cannot be read shows no preview.
  - Enforced by: post, editMessage, messages.links
- **R19** Channel admins can connect integrations to their channel. Workspace admins can connect them to public channels without joining and to private channels they belong to. A secret address shown once lets the integration post messages under its own name. The Webhooks page records who connected it. Messages stop when the integration is disconnected or the channel is archived. One page lists the webhooks of all channels a person is in. Workspace admins can see and disconnect all webhooks, but private channels they do not belong to stay unnamed.
  - Enforced by: createHook, revokeHook, webhooks, hooks, incoming
- **R20** Workspace admins make a channel one everyone in the workspace is a member of, or optional again; such a channel is public, everyone is added, people who come later join it when they open the app, and nobody leaves it, is removed from it or archives it while it stays so.
  - Enforced by: setMandatory, joinMandatory, leaveChannel, removeMember, archiveChannel, updateChannel, channels.mandatory
- **R21** Files added to a draft wait in it, seen only by its author, until the message is sent; sending moves them to the message so each file is held once, and a draft holding files is not deleted on its own.
  - Enforced by: setDraftFiles, post, channel, thread, attachments.access, attachments.draft
- **R22** A draft follows its author across devices; a device that saw an older version does not overwrite a newer one.
  - Enforced by: drafts.access, drafts.unique
- **R23** Emoticons typed on their own and known emoji names between colons become the emoji they stand for when a message is sent or changed; code and web addresses keep what was written, and an integration's names between colons become emoji too.
  - Enforced by: post, editMessage, react, incoming
- **R24** Only a workspace admin brings a Slack workspace over from its export: people are matched by e-mail address and can be changed before the start; channels, direct messages, threads and reactions keep their authors and times, people without an account here keep their Slack name, a private conversation without anyone here is left out, and running it again skips what is already here.
  - Enforced by: startSlackImport, slackImport, setImportPerson, runSlackImport, discardImport, imports.access
- **R25** A Slack import starts only when the admin has decided for every person of the export without an account here who wrote messages: name a person here, invite them and match again, keep their messages under their Slack name, or leave their messages out. Left out messages do not come over, except that a thread they started stays as a removed message with its replies. Someone kept under their Slack name can be named after the import; their messages, reactions and channels then move to that person.
  - Enforced by: startSlackImport, slackImport, decideImportPerson, rematchImportPeople, runSlackImport, assignImportPerson
- **R26** Files a Slack export names only by their address at Slack come over once the import is done and a workspace admin approved Slack's file address for the app: each is attached to its message in place of the note with its name; a file Slack no longer gives stays a note. The addresses carry the export's access token, so only the admin who imports and the app see them.
  - Enforced by: requestSlackFiles, fetchSlackFiles, importFiles.access
- **R27** Only a workspace admin adds, changes, switches off or removes a Slack app. Its bot token is shown once and a new one ends the old one; its signing secret is read only by admins and the app; the addresses it is called at are used only after an admin approved them, and its events address counts as checked only when it answered the signed challenge.
  - Enforced by: addSlackApp, updateSlackApp, newSlackToken, disableSlackApp, removeSlackApp, verifySlackApp, slackAppsAdmin, slackSecrets.access
- **R28** A Slack app works through the Slack Web API with its bot token and gets answers as Slack gives them. It reads and writes only in conversations a member added it to, only what its scopes allow, and never changes or deletes what others wrote; its messages carry its name.
  - Enforced by: slackApi, inviteSlackApp, removeSlackAppFromChannel, channelApps, appChannels.access
- **R29** What happens in the conversations a Slack app is in reaches it as Slack events, signed as Slack signs, when it subscribed to them and never for its own messages. A delivery its address does not take is tried again three times and then dropped; admins see why.
  - Enforced by: post, react, joinChannel, createChannel, slackDeliveries.access, slackDeliveries.attempt, slackApps.problem
- **R30** A slash command or a click on a button or menu of an app message goes to its app, signed, and only from members of the conversation. What the app answers for the person alone is seen only by them, and they can take it away; the app may answer later at the address it was given, into the conversation or in place of what it sent.
  - Enforced by: slackCommand, slackAction, slackRespond, dismissEphemeral, ephemerals.access, slackInteractions.access
- **R31** A Slack app opens a form for a person with the trigger of their command or click, once and only shortly after. Required fields are checked before the form goes to the app; the app answers with errors at fields, a next step, a change or closing; a form the app does not take shows why, and closing reaches the app only when it asked for that.
  - Enforced by: slackSubmitView, slackCloseView, slackApi, slackViews.access, slackViews.unique(viewId)
- **R32** Other apps post, change and delete messages and list channels through chat-message@1 and chat-channel@1, as through Slack's Web API, with two ways in: for a person, the same rights as in Teams itself; for an app acting as itself, only after a workspace admin added it with scopes (which grants it the calls on the platform, closed by default), only in channels members added it to, only its own messages, never once it is switched off, and without a token.
  - Enforced by: chatPost, chatUpdate, chatDelete, chatChannels, addOpenbaseApp, slackApps.openbaseApp
- **R33** A conversation's huddle is the meeting room of its record: whoever may read the conversation joins it, whoever may write it moderates, and nobody else gets in. The conversation says who of the workspace is in it now, from the room itself, and nobody once it ended. One line in the conversation per huddle says who started it and, once it ended, who was in it and how long it lasted. The huddle's chat is the thread of that line, so it stays in the conversation after the call; nothing else of the call is kept.
  - Enforced by: huddleStarted, huddleJoined, huddleLeft, huddleEnded, channels.access, channels.huddle, messages.huddle
- **R34** A huddle started in a direct message between two rings the other person, as in Slack: in front of what they do and with a sound while an app is open, as a phone call on the iPhone also while it is locked or the app is closed, through a notification elsewhere while no app is open, unless the conversation is muted or set to nothing or their status keeps it quiet. Whoever it rings joins it or answers Not now, which stops it ringing on all their devices and tells nobody; the huddle stays to join from the conversation. It rings no more once they are in it, it ended or it rang for a while; a huddle in a channel or a group never rings.
  - Enforced by: dismissHuddle, sidebar, channel, channels.huddleSession, states.huddleDismissed
- **R35** Anyone may report a message someone else wrote that they can read, once, with an optional reason. The workspace admins are notified with who reported whom, where, the message and the reason, and the person who wrote it is not told; the report is kept for its reporter and the admins.
  - Enforced by: report, reports.access
- **R36** Each person may block another and unblock them again. Blocking hides the other's messages from them and stops the other's messages notifying them or counting as unread for them, and leaves them out of Threads and Saved, with the threads the other started; the other is not told.
  - Enforced by: block, sidebar, threads, savedMessages, blocks.access
- **R37** Whoever starts a thread, replies in it or is mentioned in it follows it: they are notified of its replies and find it under Threads, the thread with the newest reply first, while they may read its conversation. Its replies count as unread for them until they read the thread, apart from the conversation’s unread messages. @channel and @here in a reply notify the members but do not make them follow the thread, so it does not count for them.
  - Enforced by: threads, readThreads, thread, sidebar, post, messages.followers, unread.journal

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1)

- Given a public channel
- When a colleague who is not in it searches, joins and writes
- Then they find it, become a member and their message is in the channel
- Covers: browse, joinChannel, post, channel, createChannel, sidebar

### S2 (R2) - refused

- Given a private channel
- When someone outside it opens, joins, writes or searches it
- Then it is refused and not listed, until a member adds them
- Covers: channel, joinChannel, post, browse, addMembers

### S3 (R3) - refused

- Given two colleagues
- When each opens a direct message with the other and a third person tries to read it
- Then both land in the same conversation and the third is refused
- Covers: openDirect, post, sidebar

### S3a (R3)

- Given one person
- When they open the app, and later a direct message with only themselves, and write in it
- Then a conversation of their own is in their direct messages from the start, as in Slack, the same every time, shown with their face, and nobody else reads it
- Covers: joinMandatory, openDirect, post, sidebar

### S4 (R4)

- Given a channel with two members
- When one writes and the other reads
- Then the message is unread for the other until they read it, never for the author
- Covers: post, sidebar, read, channel

### S5 (R5)

- Given a channel with three members
- When one mentions another, then writes `@here` while nobody else is online, then `@channel`
- Then the mentioned person has a mention, the third only an unread message; `@here` adds only unread messages, `@channel` a mention for both
- Covers: post, sidebar

### S6 (R6)

- Given a message in a channel
- When colleagues reply, also to a reply
- Then all replies are in its thread, it counts them and their authors, and the channel lists only the message
- Covers: post, thread, extras

### S7 (R7) - refused

- Given a message
- When its author corrects it and someone else tries to
- Then the correction is marked as edited and the other is refused
- Covers: editMessage

### S8 (R7) - refused

- Given a message with a reply and one without
- When a stranger tries to delete one, then the author deletes both
- Then the stranger is refused, the one without replies is gone and the other leaves a note above its thread
- Covers: deleteMessage

### S9 (R8)

- Given a message
- When two people react with the same emoji and one takes it back
- Then the reaction lists who is left, and something that is neither an emoji nor a few words on one line is refused
- Covers: react

### S10 (R9)

- Given a message
- When a member pins it and saves it for later
- Then the channel shows it pinned for everyone, the saved one only for that member
- Covers: pinMessage, saveMessage, channel

### S11 (R10)

- Given a member who stars and mutes a channel
- When someone mentions them there
- Then the channel is starred and muted, counts the mention, and the totals leave it out
- Covers: settings, sidebar, post

### S12 (R11) - refused

- Given a channel
- When a member changes the topic, tries to rename it, and an admin renames and archives it
- Then the topic changes, the rename by the member is refused, and the archived channel takes no message until it is back
- Covers: updateChannel, archiveChannel, post, channel

### S13 (R12) - refused

- Given a channel with its only admin and two members
- When the admin tries to leave, a member tries to remove another, then the admin names a new admin and leaves
- Then leaving first and removing by the member are refused; afterwards the new admin removes the other
- Covers: leaveChannel, removeMember, channel

### S14 (R13) - refused

- Given a workspace without a meeting app
- When a member starts a meeting in a channel
- Then they are told to install Meet
- Covers: startMeeting

### S15 (R14)

- Given a private channel
- When a member sends a file
- Then the other member sees it with the message, someone outside does not
- Covers: post, extras

### S16 (R15)

- Given a word in a public and in a private channel
- When a colleague who is only in the public one searches it
- Then they find only the public message; the author finds both
- Covers: post, extras

### S17 (R16)

- Given a message with a thread
- When a colleague replies and also sends the reply to the channel, then changes and deletes the copy
- Then the channel shows the reply, the change reaches both, deleting the copy keeps the reply, deleting the reply removes the copy
- Covers: post, editMessage, deleteMessage, extras

### S18 (R5)

- Given a new channel and a new direct message
- When members look at their notification settings without changing them
- Then the channel notifies about mentions, the direct message about every message
- Covers: sidebar, openDirect, post

### S19 (R8) - refused

- Given a message
- When a colleague reacts with a few words, then with two lines and with too many characters
- Then the words are a reaction, the others are refused
- Covers: react

### S20 (R17)

- Given messages with and without a web address and a thread reply
- When someone filters by link, thread and author
- Then each filter finds exactly its messages, and an added address counts after the edit
- Covers: post, editMessage

### S21 (R19) - refused

- Given a channel with an admin and a member
- When the member tries to connect an integration, the admin connects one that posts, the channel is archived and the integration disconnected
- Then the member is refused, the message carries the integration's name, an archived channel and a disconnected address take nothing
- Covers: createHook, hooks, incoming, revokeHook, archiveChannel

### S22 (R18)

- Given a message that names the same web address twice
- When the background reading has run and the address is edited out
- Then the address is read once and has one preview with its site; after the edit neither is left
- Covers: post, editMessage

### S23 (R20) - refused

- Given a private channel with a channel admin who is no workspace admin
- When the channel admin and then a workspace admin make it one everyone is in, and members try to leave, remove, archive or make it private
- Then only the workspace admin may; it becomes public with everyone in it, leaving, removing, archiving and making it private are refused until it is optional again
- Covers: setMandatory, channel, leaveChannel, removeMember, archiveChannel, updateChannel

### S24 (R20)

- Given a channel everyone is in again after a colleague had left it while it was optional
- When people open the app and join the channels everyone is in
- Then the colleague is a member, and nobody is added twice
- Covers: joinMandatory, setMandatory, sidebar

### S25 (R21) - refused

- Given a channel and a thread with a file added to the person's draft
- When the draft is read by its author and a colleague, deleted directly, and the message is sent
- Then only the author sees the file in the draft, the draft is not deleted while it holds it, and after sending the same attachment belongs to the message and the draft is gone
- Covers: setDraftFiles, post, channel, thread, extras

### S26 (R22) - refused

- Given a draft changed on one device after another device read it
- When the other device saves what it saw before
- Then the save is refused and the newer draft stays

### S27 (R23)

- Given a message with emoticons, emoji names, a web address and code
- When it is sent, changed and reacted to by name
- Then the emoticons and known names show as emoji, an unknown name, the web address and the code stay as written, and the reaction is the emoji
- Covers: post, editMessage, react

### S28 (R24)

- Given a Slack export with a public and a private channel, a thread, reactions, a direct message, a bot and a person without an account here
- When an admin uploads it, says who one person is, tries to run it, keeps the other under their Slack name, runs the import until it is done and runs it again
- Then the run is refused while a person without an account who wrote messages has no decision; afterwards the conversations, threads and reactions are there with their Slack authors and times, the person without an account shows with their Slack name, the private channel only for its members, and the second run brings nothing twice
- Covers: startSlackImport, slackImport, setImportPerson, decideImportPerson, runSlackImport

### S29 (R24) - refused

- Given a Slack export uploaded by a member who is not an admin
- When they start, read or run an import
- Then each is refused and nothing is brought over
- Covers: startSlackImport, slackImport, runSlackImport

### S30 (R24)

- Given a Slack import that was brought over
- When the admin discards it
- Then the import is gone and the conversations brought over stay
- Covers: discardImport

### S31 (R25)

- Given a Slack import that is done, with a person kept under their Slack name who wrote a message, reacted to one and was a member of a channel
- When the admin names a person here for them
- Then the message is that person's, the reaction is theirs and they are a member of the channel; a person who already had an account cannot be named this way
- Covers: assignImportPerson, slackImport

### S32 (R25)

- Given a Slack export where a person without an account here started a thread and wrote another message
- When the admin sets a matched person to no account, matches again, leaves the other person's messages out and runs the import
- Then the matched person is found again by e-mail address; neither left out message is there, the thread stays with a removed message as its start and the replies of others, and the report counts what was left out
- Covers: decideImportPerson, rematchImportPeople, setImportPerson, runSlackImport

### S33 (R26)

- Given a Slack import that is done, with a message that names a file by its address at Slack
- When the admin starts fetching before the address is approved, asks for the approval, an admin approves it and the admin starts again
- Then the first start is refused; afterwards the file hangs on its message, the note with its name is gone, and a colleague sees none of the addresses
- Covers: requestSlackFiles, fetchSlackFiles, slackImport

### S34 (R27) - refused

- Given a workspace admin and a colleague
- When the admin adds a Slack app from its manifest and signing secret, and the colleague tries the same
- Then the admin sees the bot token once and the addresses to approve; the colleague sees the app with its commands but neither the secret nor the addresses, and is refused adding one or reading the admin list
- Covers: addSlackApp, slackAppList, slackAppsAdmin

### S35 (R27) - refused

- Given a manifest in Socket Mode, one without a name and a signing secret that is too short
- When an admin adds each
- Then each is refused with what to change
- Covers: addSlackApp

### S36 (R28)

- Given a Slack app with its bot token
- When it calls auth.test as JSON and as a form, an unknown method and a message without a conversation, and a person calls the API action directly
- Then it gets its Slack ids, then Slack's errors; the person is refused
- Covers: slackApi

### S37 (R28) - refused

- Given a public channel with a colleague and a Slack app outside it
- When the app tries to write and read, someone outside tries to add it, the colleague adds it, the app writes, replies, reacts, changes and deletes, a second app tries to change its message, and the colleague takes it out
- Then before it is added and after it is taken out it is refused; in between its messages carry its name, mentions and threads work, and the other app cannot change or delete them
- Covers: slackApi, inviteSlackApp, channelApps, removeSlackAppFromChannel

### S38 (R28) - refused

- Given a Slack app that may only read channels, and a private channel
- When it lists people and conversations and writes
- Then what its scopes do not allow is refused with the scope it needs, and the private channel it was not added to is not listed
- Covers: slackApi, inviteSlackApp

### S39 (R28)

- Given a Slack app and a colleague
- When the app opens a direct message with the colleague and joins a public channel itself
- Then both work, and the app is a member where it joined
- Covers: slackApi, inviteSlackApp

### S40 (R27)

- Given a Slack app with a working token
- When an admin switches it off, gives it a new token and removes it
- Then the old token stops at once and the app leaves the list; the new token works until the app is removed
- Covers: disableSlackApp, newSlackToken, removeSlackApp, slackAppList

### S41 (R29)

- Given a channel with two Slack apps, one subscribed to messages
- When a colleague writes and names the other app
- Then the subscribed app gets the message and the named app gets app_mention, both signed as Slack signs
- Covers: post

### S42 (R29)

- Given a channel with a Slack app subscribed to messages
- When the app writes, and a colleague replies in a thread
- Then the app does not get its own message; the reply carries its thread
- Covers: post, slackApi

### S43 (R29)

- Given a Slack app subscribed to messages whose events address is not approved yet
- When a colleague writes, an admin approves the address, and later the address answers with an error until the retries run out
- Then the event waits with why and arrives once the address is approved, which clears the problem; the failing one is tried three times more, then dropped, and the admin sees why
- Covers: post, slackAppsAdmin

### S44 (R29)

- Given a Slack app subscribed to reactions, joins and new channels
- When a colleague reacts and takes it back, someone joins and a public channel is made
- Then each reaches the app as its Slack event
- Covers: react, joinChannel, createChannel

### S45 (R30) - refused

- Given a channel with a Slack app that has a slash command
- When a member types it, someone outside the channel types it, and an unknown command is typed; the app answers for the person alone, with plain text, fails or answers nothing
- Then the command reaches the app signed; the answer is seen only by the person; the outsider is refused, an unknown command is not found, a failure is shown to the person
- Covers: slackCommand

### S46 (R30)

- Given a slash command that reached its app
- When the app answers at its response address into the conversation and for the person alone, someone tries that address directly, and another person and then the person take the answer away
- Then the conversation shows the answer, the private answer only the person; the direct call is refused, only the person takes their answer away
- Covers: slackCommand, slackRespond, dismissEphemeral

### S47 (R30) - refused

- Given an app message with a button and a menu in a channel
- When a member clicks, someone chooses an option that is not there, someone outside clicks, and the app replaces its message
- Then the click reaches the app with what was chosen; the wrong option and the outsider are refused; the message shows what the app sent instead
- Covers: slackAction

### S48 (R31) - refused

- Given a click that reached its app
- When the app opens a form with an unknown, a used and an expired trigger and with its trigger, then changes it with an old hash; the person sends it without a required field and with it, and the app answers with errors, a next form and closing
- Then wrong triggers and the old hash are refused; the missing field is named before it reaches the app; errors show at their fields, the next form comes on top, closing clears them
- Covers: slackApi, slackSubmitView, slackAction

### S49 (R31)

- Given a form of a Slack app that asked to hear about closing, and one that did not
- When the person sends a form the app does not take, then closes both
- Then the form shows why; only the app that asked hears that its form was closed
- Covers: slackSubmitView, slackCloseView

### S50 (R27) - refused

- Given a Slack app with a working token
- When a colleague tries to change it, an admin gives it a changed manifest, a colleague tries to check its events address and the admin checks it while the address answers without the challenge
- Then the colleague is refused; the name, commands and addresses change and the token keeps working; the check is refused for the colleague and fails for the admin with why, so the address does not count as checked
- Covers: updateSlackApp, verifySlackApp, slackAppList

### S51 (R32) - refused

- Given an app of the workspace an admin has not added, a public channel and a private channel the person is not in
- When the app posts into the public channel; the person, through another app, lists their channels, posts with mrkdwn, changes and deletes the message, and posts into the private channel
- Then the app is refused and told an admin adds it under Apps; the person posts under their own name in Markdown, changes and deletes it, and is refused in the private channel
- Covers: chatPost, chatUpdate, chatDelete, chatChannels

### S52 (R32) - refused

- Given an app of the workspace
- When an employee adds it, an admin adds an unknown app, asks for a scope Teams does not know, adds it, adds it again and asks for a token
- Then only the admin adds it, once, with known scopes; it shows as an app of the workspace without a token and no longer as a request
- Covers: addOpenbaseApp, openbaseAppRequests, slackAppsAdmin

### S53 (R32)

- Given an added app and a channel it is not in
- When it posts there, is added, lists its channels, posts, replies in the thread, changes and deletes its messages, tries to change a person's message and posts after it was switched off
- Then it posts only after it was added, under its own name in Markdown; it changes and deletes only its own messages; once switched off it is refused
- Covers: chatChannels, chatPost, chatUpdate, chatDelete, inviteSlackApp, disableSlackApp

### S54 (R33)

- Given a channel and a direct message nobody has a huddle in
- When the members open them and the sidebar
- Then each says nobody is in its huddle
- Covers: channel, sidebar

### S55 (R34)

- Given a huddle one of two people in a direct message started, and one in a channel
- When the other person reads the sidebar, answers Not now, a new huddle starts, they mute the conversation, and someone outside answers
- Then it rings only the other person of the direct message; Not now stops the ring while the huddle goes on, a new huddle rings again, a muted conversation does not ring, and someone outside is refused
- Covers: dismissHuddle, sidebar, channel, openDirect

### S56 (R24)

- Given a Slack export of a workspace with many people in a channel, more than one page of the import's lists holds, a few of whom wrote messages, and deactivated accounts that were only members, one of which reacted
- When an admin uploads it, names one person, leaves the others out, matches again and runs the import
- Then every active person and the deactivated account that reacted are listed with what they wrote, the other deactivated accounts are not, the decisions hold, and the import brings the channel over
- Covers: startSlackImport, slackImport, setImportPerson, decideImportPerson, rematchImportPeople, runSlackImport

### S57 (R35)

- Given a message in a channel
- When a member reports it with a reason, reports it again, and its author tries to report their own
- Then one report holds the reason, the second changes nothing and the author is refused
- Covers: report

### S58 (R36)

- Given two members of a channel
- When one blocks the other, the other writes, and the first unblocks them
- Then the sidebar lists the blocked person, the message counts as unread for nobody but stays for everyone else, and unblocking empties the list
- Covers: block, sidebar

### S59 (R35) - refused

- Given a member's message that another member reported
- When its author and a third member look for the report, and an admin does
- Then neither member gets it, the admin does
- Covers: report

### S60 (R36) - refused

- Given a member who blocked another
- When the blocked person and a third member look for the block
- Then neither gets it, so nobody learns they were blocked
- Covers: block

### S61 (R19)

- Given a channel with a webhook, its admin, a member and someone outside it
- When each opens the webhooks page
- Then the admin may disconnect it and connect another, the member only sees it, and the person outside does not
- Covers: webhooks, createHook

### S62 (R19) - refused

- Given a private channel with a webhook that the workspace admin is not in
- When a member and then the workspace admin disconnect the webhook
- Then the member is refused; the admin sees it without the channel's name, and its address stops
- Covers: webhooks, revokeHook, createHook

### S63 (R37)

- Given two threads of one person, both answered by a second, who mentions a third in the later one
- When each looks at Threads
- Then the first finds both, the one with the newest reply on top with how many replies it has and the last two; the third finds only the one they were mentioned in
- Covers: threads, post

### S64 (R37)

- Given a reply in someone’s thread
- When they look at Threads and then read it
- Then the reply is unread there and not in the channel, and no longer once read, in one thread or in all; replies in a muted conversation are not in the total
- Covers: threads, readThreads, sidebar, thread

### S65 (R37)

- Given a thread in a private channel that a member answered
- When the member is removed from the channel
- Then they no longer find the thread under Threads
- Covers: threads

### S66 (R9)

- Given two messages someone saved
- When they open Saved, and then one of the messages is deleted
- Then both are listed with text, author and conversation, the last saved first, for nobody else; the deleted one goes
- Covers: savedMessages, saveMessage

### S67 (R36)

- Given someone who saved a message of a person and follows a thread that person started, with an unread reply
- When they block that person and others reply in the thread
- Then the message is not under Saved, the thread not under Threads, and neither the earlier reply nor the new ones count; unblocking brings the message back
- Covers: block, savedMessages, threads, sidebar

### S68 (R37)

- Given a thread and a member who does not follow it
- When someone writes @channel in it
- Then the reply counts as unread for whoever follows the thread, not for that member, who does not find it under Threads
- Covers: post, threads, sidebar

### S69 (R9)

- Given a saved message, and more than a page of later ones in a private channel
- When the person is removed from that channel
- Then Saved shows the message they may still read
- Covers: savedMessages

### S70 (R26)

- Given a Slack import whose files are being fetched, one of which Slack redirects to a login page instead of handing over
- When the app fetches the next files, and later an admin withdraws the approval of Slack's file address
- Then the redirected file counts as no longer reachable and stays a note, the files after it are attached; without the approval the files left keep waiting
- Covers: fetchSlackFiles

### S71 (R19)

- Given a public channel of someone else that the workspace admin is not in
- When the workspace admin connects a webhook to it
- Then the page offers the channel, the webhook posts under its own name, and the admin stays outside the channel
- Covers: webhooks, createHook, incoming

## Shared data

- Holds **chat-channel@1** in channels, for Apps of the workspace that post into channels, such as a daily code updates note
- Holds **chat-message@1** in messages, for Apps of the workspace that post, change and delete their own messages in channels
- Asks for **meeting@1**: Starting a meeting for a conversation at the workspace meeting app
