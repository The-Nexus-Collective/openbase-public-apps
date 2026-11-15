# Domain

Design version 1, status: confirmed.

Chat for the workspace, like Slack: public and private channels, direct messages with one or more colleagues, threads, mentions, reactions, files, pinned and saved messages, search and notifications, with unread state per person. A meeting for a conversation comes from the workspace’s meeting app (OpenMeet, through the meeting@1 format) and is posted with its link. The app keeps channels, members, messages with their attachments, each person’s read state and settings, a journal of unread messages and mentions per person and conversation, drafts and saved messages.

## Rules

- **R1** A public channel is found and joined by everyone in the workspace; whoever writes in it becomes a member.
  - Enforced by: channels.access, browse, joinChannel, post
- **R2** A private channel and its messages, files and members are seen only by its members; members add others.
  - Enforced by: channels.access, messages.access, attachments.access, addMembers
- **R3** A direct message belongs to the people in it; the same people always meet in the same conversation.
  - Enforced by: channels.unique, openDirect
- **R4** Messages from others count as unread for each member until they have seen them; the person’s own messages never do.
  - Enforced by: read, sidebar, post, unread.journal
- **R5** A mention, a direct message or a mention of the whole channel counts separately and notifies the person, unless they turned notifications off.
  - Enforced by: post, messages.mentions, sidebar
- **R6** A reply goes into the thread of the message it answers, one level deep; the message shows how many replies it has and who wrote them, and the channel is not counted as unread for it.
  - Enforced by: post, thread, extras, messages.parent
- **R7** Only the author changes the text of a message; the author or a channel admin deletes it, and a message with replies leaves a note so the thread stays.
  - Enforced by: editMessage, deleteMessage
- **R8** Each person reacts once per emoji to a message and can take it back.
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
- Then the reaction lists who is left, and something that is not an emoji is refused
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
