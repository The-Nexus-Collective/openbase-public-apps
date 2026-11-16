# Domain

Design version 1, status: confirmed.

Chat for the workspace, like Slack: public and private channels, direct messages with one or more colleagues, threads, mentions, reactions, files, pinned and saved messages, search with filters, an activity view and notifications, with unread state per person. Thread replies can also be sent to the conversation, messages can be quoted, web addresses get a preview, and integrations of other services post into channels through a secret address. A meeting for a conversation comes from the workspace’s meeting app (OpenMeet, through the meeting@1 format) and is posted with its link. The app keeps channels, members, messages with their attachments, each person’s read state and settings, a journal of unread messages and mentions per person and conversation, drafts and saved messages.

## Rules

- **R1** A public channel is found and joined by everyone in the workspace; whoever writes in it becomes a member.
  - Enforced by: channels.access, browse, joinChannel, post
- **R2** A private channel and its messages, files and members are seen only by its members; members add others.
  - Enforced by: channels.access, messages.access, attachments.access, addMembers
- **R3** A direct message belongs to the people in it; the same people always meet in the same conversation.
  - Enforced by: channels.unique, openDirect
- **R4** Messages from others count as unread for each member until they have seen them; the person’s own messages never do.
  - Enforced by: read, sidebar, post, unread.journal
- **R5** A mention, a direct message or a mention of the whole channel counts separately and notifies the person, unless they turned notifications off; without a setting of their own people hear about every direct message and about mentions in channels.
  - Enforced by: post, messages.mentions, sidebar, settings
- **R6** A reply goes into the thread of the message it answers, one level deep; the message shows how many replies it has and who wrote them, and the channel is not counted as unread for it.
  - Enforced by: post, thread, extras, messages.parent
- **R7** Only the author changes the text of a message; the author or a channel admin deletes it, and a message with replies leaves a note so the thread stays.
  - Enforced by: editMessage, deleteMessage
- **R8** Each person reacts once per reaction to a message, an emoji or a few words on one line, and can take it back.
  - Enforced by: react
- **R9** Pinned messages are for every member; saved messages are the person’s own.
  - Enforced by: pinMessage, saveMessage, saved.access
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
- **R19** Channel admins connect integrations that post into their channel through a secret address shown once; the messages carry the integration's name and the person who connected it, and stop when it is disconnected or the channel is archived.
  - Enforced by: createHook, revokeHook, hooks, incoming
- **R20** Workspace admins make a channel one everyone in the workspace is a member of, or optional again; such a channel is public, everyone is added, people who come later join it when they open the app, and nobody leaves it, is removed from it or archives it while it stays so.
  - Enforced by: setMandatory, joinMandatory, leaveChannel, removeMember, archiveChannel, updateChannel, channels.mandatory
- **R21** Files added to a draft wait in it, seen only by its author, until the message is sent; sending moves them to the message so each file is held once, and a draft holding files is not deleted on its own.
  - Enforced by: setDraftFiles, post, channel, thread, attachments.access, attachments.draft
- **R22** A draft follows its author across devices; a device that saw an older version does not overwrite a newer one.
  - Enforced by: drafts.access, drafts.unique
- **R23** Emoticons typed on their own and known emoji names between colons become the emoji they stand for when a message is sent or changed; code and web addresses keep what was written, and an integration's names between colons become emoji too.
  - Enforced by: post, editMessage, react, incoming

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

### S4 (R4)

- Given a channel with two members
- When one writes and the other reads
- Then the message is unread for the other until they read it, never for the author
- Covers: post, sidebar, read, channel

### S5 (R5)

- Given a channel with three members
- When one mentions another
- Then the mentioned person has a mention, the third only an unread message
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
- Then they are told to install OpenMeet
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
