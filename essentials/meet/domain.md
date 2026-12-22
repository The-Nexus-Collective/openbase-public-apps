# Domain

Design version 1, status: confirmed.

Video meetings for the workspace, like Google Meet: start one at once, create a link for later, or plan one in the calendar with invitations; the link opens in the browser in its own tab and works without an OpenBase account — colleagues who are signed in join as themselves, everyone else types a name and waits until a host lets them in; callers join by phone with a PIN; hosts and co-hosts admit, mute, record and end. Each meeting is a room of the OS meeting service; the app keeps who hosts it, who is invited, who asked to join, the settings and the latest recording.

## Rules

- **R1** A meeting is seen only by its host, co-hosts and invited colleagues. Others in the workspace get in with its code or link when it is open to the workspace; otherwise they ask the hosts.
  - Enforced by: rooms.access, enter, room, home
- **R2** Only the host and co-hosts change a meeting, invite or uninvite colleagues, choose co-hosts, replace the guest link, open dial-in, plan it, mail invitations and delete it.
  - Enforced by: update, invite, uninvite, guestLink, dialIn, plan, sendInvites, remove, answer
- **R3** Every meeting has its own code; no two meetings share one.
  - Enforced by: rooms.unique, create
- **R4** The meeting link is the guest link: it opens in the browser in its own tab, and people outside the workspace join with it and wait until a host lets them in. A replaced link, turning guests off or deleting the meeting makes the link stop working.
  - Enforced by: guestLink, update, remove
- **R5** A planned meeting is an event in the person's own calendar with the colleague link, which carries the code so Meet's apps join it in the app, the guest link and the dial-in; attendees are invited, and deleting the meeting cancels the event. Only someone with access to that calendar can change the event; anyone else is told so.
  - Enforced by: plan, planned, calendars, remove
- **R6** A meeting is recorded only when it allows recording; the recording stays with the meeting and its hosts are told when it is ready.
  - Enforced by: update, room
- **R7** Hosts admit or decline who asks to join; someone declined may ask again.
  - Enforced by: enter, answer
- **R8** Join preferences are the person's own.
  - Enforced by: prefs.access
- **R9** Deleting a meeting that is not planned can be undone; it comes back with a new guest link.
  - Enforced by: remove, restore
- **R10** Invitations by mail go out from the person’s own mailbox and only to well-formed addresses.
  - Enforced by: sendInvites
- **R11** The start page shows the person’s meetings and the video meetings in their calendar.
  - Enforced by: home, suggest
- **R12** Hosts see who took part in each past meeting and when, and may end a running meeting for everyone.
  - Enforced by: history, end
- **R13** Other apps of the workspace, such as a chat or a calendar, get a meeting with its links for the person asking: the colleague link with its code and the guest link; only its hosts change or end it.
  - Enforced by: scheduleMeeting, rescheduleMeeting, cancelMeeting
- **R14** Notices reach each person in the language they chose in OpenBase.one (English, German, Polish or Norwegian), English when they chose none; an untitled meeting, the guest invitation mail and the calendar links are in the language of the person who makes them.
  - Enforced by: invite, create, sendInvites, plan

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R3)

- Given a person
- When they create two meetings
- Then each has its own code like abc-defg-hij and a guest link, and the meeting link is that guest link
- Covers: create, room

### S2 (R1)

- Given a meeting open to the workspace
- When a colleague who was not invited opens it with its code
- Then they are let in and see the meeting
- Covers: enter, room

### S3 (R1) - refused

- Given a meeting of someone else
- When a colleague without the link reads or lists it
- Then they see nothing of it
- Covers: room, home

### S4 (R7)

- Given a meeting only for invited people
- When a colleague asks to join, the host declines, the colleague asks again and the host admits
- Then the colleague is told each step and finally sees the meeting
- Covers: enter, answer

### S5 (R2) - refused

- Given a meeting a colleague was invited to
- When the colleague changes its settings, invites, uninvites, replaces the guest link, opens dial-in, plans, mails or deletes it
- Then it is refused
- Covers: update, invite, uninvite, guestLink, dialIn, plan, sendInvites, remove

### S6 (R4)

- Given a meeting with a guest link
- When the host replaces the link and then turns guests off
- Then the new link differs from the old, and with guests off there is no guest link
- Covers: guestLink, update

### S7 (R5) - refused

- Given a person and a calendar that is not theirs
- When they plan a meeting in it
- Then it is refused and nothing is planned
- Covers: plan, calendars, planned

### S8 (R9)

- Given a meeting
- When the host deletes it and undoes the deletion
- Then it is back with a new guest link
- Covers: remove, restore, room

### S9 (R8) - refused

- Given a person's join preferences
- When a colleague reads or changes them
- Then they see nothing and change nothing

### S10 (R12)

- Given a new meeting
- When the host looks at its history
- Then it has no past meetings yet
- Covers: history, end

### S11 (R10) - refused

- Given a meeting
- When the host mails an invitation to something that is not a mail address
- Then it is refused
- Covers: sendInvites

### S12 (R11)

- Given a person who created a meeting and invited a colleague
- When both open the start page
- Then the host sees it as host, the colleague as invited, and invitees can be found by name
- Covers: home, invite, uninvite, suggest

### S13 (R3) - refused

- Given a meeting with a code
- When another meeting with the same code is written
- Then it is refused

### S14 (R6)

- Given a meeting
- When the host turns recording off
- Then the meeting no longer allows recording
- Covers: update, room

### S15 (R1) - refused

- Given a meeting for invited people only
- When a colleague who is neither invited nor admitted opens it
- Then they only see that they asked to join
- Covers: enter, room

### S16 (R13)

- Given another app asks for a meeting for a channel
- When the person asks, then changes its time and ends it
- Then the meeting has its links, takes the new time and is gone afterwards
- Covers: scheduleMeeting, rescheduleMeeting, cancelMeeting

### S17 (R13) - refused

- Given a meeting another app asked for
- When a colleague who does not host it tries to end it
- Then it is refused
- Covers: cancelMeeting

### S18 (R14)

- Given a host and colleagues who read German, Polish, Norwegian or no chosen language
- When people create untitled meetings and the host invites the colleagues to a meeting
- Then each untitled meeting is named in its creator's language and each colleague's invitation notice is in their own language
- Covers: create, room, invite

### S19 (R13)

- Given a meeting another app asked for, open to the workspace, and one only for invited people
- When a colleague's program joins each of them
- Then in the open one they get in as with its link; in the closed one they wait until the host decides, and once the host declines they are told so
- Covers: scheduleMeeting, joinMeeting, update, answer, room

### S20 (R8)

- Given a person saved join preferences
- When a colleague has tried to change them and the person opens them
- Then they see them as they saved them

### S21 (R1)

- Given a meeting open to the workspace
- When a colleague who was not invited opens its guest link in Meet's app
- Then they are let in as with its code
- Covers: enter

### S22 (R1)

- Given a meeting only for invited people
- When a colleague who was not invited opens its guest link in Meet's app
- Then they wait until the hosts decide
- Covers: enter
