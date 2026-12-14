# Domain

Design version 4, status: confirmed.

The calendar of every person in the workspace: see their own calendars and those of shared accounts in day, three-day, week, month and schedule views, plan events with repetition, guests, reminders and a video meeting, answer invitations, find times when colleagues are free, and move events by dragging. The events stay in the OS calendars (CalDAV, so phones and desktop programs see the same); the app keeps only each person's display preferences and the video meetings it opened itself for events. When an app of the workspace keeps meetings (meeting@1, such as Meet), an event's video meeting is made and joined there.

## Rules

- **R1** An event keeps its local time when the clocks change: a weekly meeting at 09:00 stays at 09:00 in summer and winter.
  - Enforced by: save
- **R2** Changing one occurrence of a series leaves the other occurrences as they were.
  - Enforced by: save
- **R3** Changing an occurrence and the following ones ends the series before it and continues it as a new series.
  - Enforced by: save
- **R4** Deleting one occurrence skips only that one; deleting from the first occurrence on removes the whole series.
  - Enforced by: remove
- **R5** All-day events are stored as dates, so they fall on the same days in every time zone.
  - Enforced by: save
- **R6** Events at the same time are drawn next to each other, never on top of each other.
  - Enforced by: events
- **R7** A person's calendar preferences are theirs alone: nobody else reads or changes them.
  - Enforced by: prefs.access, calendarPrefs.access
- **R8** Events are reached only in the calendars the person has; others are neither read nor changed.
  - Enforced by: events, event, save, remove, respond
- **R9** An event cannot end before it starts.
  - Enforced by: save
- **R10** Every change to an event can be undone: the event is put back exactly as it was.
  - Enforced by: source, restore
- **R11** The video meeting of an event is seen only by its organizer and the invited colleagues who hold the invitation in their calendar.
  - Enforced by: calls.access, join
- **R12** A reminder reaches each person in the language they chose in OpenBase.one (English, German, Polish or Norwegian), English when they chose none; an untitled event's video meeting is named in its organizer's language.
  - Enforced by: save
- **R13** When an app of the workspace keeps meetings (meeting@1, such as Meet), an event's new video meeting is made there and joined there, on the web in a new tab; deleting the event or turning its video off ends that meeting. Only without such an app does the calendar open a room of its own.
  - Enforced by: save, remove

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1)

- Given a weekly meeting on Mondays at 09:00 Berlin time, starting before the change to winter time
- When the occurrences after the change are listed
- Then they still start at 09:00 local time
- Covers: save

### S2 (R2)

- Given a weekly meeting
- When one occurrence is moved and renamed
- Then only that occurrence changes; the next one is unchanged
- Covers: save

### S3 (R3)

- Given a weekly meeting
- When an occurrence and the following ones are renamed
- Then the old series ends before it and a new series with its own id starts there
- Covers: save

### S4 (R4)

- Given a weekly meeting
- When one occurrence is deleted, or the first one and all following
- Then only that occurrence is skipped, or nothing remains
- Covers: remove

### S5 (R5)

- Given no event
- When an all-day event with a reminder a day before is created
- Then it is stored as dates and keeps the reminder
- Covers: save, event

### S6 (R6)

- Given two overlapping events and one later
- When the day is laid out
- Then the overlapping ones share the width, the later one takes all of it
- Covers: events

### S7 (R7) - refused

- Given a person saved calendar preferences
- When a colleague lists or changes them
- Then the colleague sees none and is refused

### S8 (R8) - refused

- Given a calendar the person does not have
- When they list, open, save, delete or answer events in it
- Then every call is refused
- Covers: overview, events, event, save, remove, respond

### S9 (R9) - refused

- Given no event
- When an event ending before its start is saved
- Then it is refused
- Covers: save

### S10 (R10)

- Given a person with their own calendar
- When they create an event, change it, undo the change and delete it
- Then the undo restores the original and the deletion removes it
- Covers: overview, save, events, source, event, restore, remove, suggest, freeBusy, call, createCalendar

### S11 (R11) - refused

- Given a meeting the colleague is not invited to
- When the colleague lists meetings or asks to join one through a calendar that is not theirs
- Then they see none and are refused
- Covers: join, call

### S12 (R12)

- Given people who read German, Polish, Norwegian or no chosen language, each with their own calendar
- When each saves an event with a video meeting and a 10-minute reminder, with or without a title, and the reminder is due
- Then the meeting and the reminder carry the event's title or the word for event in their language, and the reminder says in their language when it starts
- Covers: save, remove

### S13 (R3)

- Given a daily meeting with a video meeting in a person's own calendar
- When they change the second occurrence and all following ones
- Then the new series has a video meeting of its own with its own link, which its organizer joins, and the old series keeps its own
- Covers: overview, save, join, source, remove

### S14 (R7)

- Given a person saved calendar preferences
- When they open them again
- Then they see them as they saved them

### S15 (R11)

- Given an event with a video meeting in a person's own calendar
- When its organizer lists the meeting and joins it
- Then they see the meeting and get in
- Covers: join

### S16 (R13)

- Given a workspace where an app keeps meetings
- When a person saves an event with a video meeting and later deletes it
- Then the meeting is asked from that app for the event, the event carries the meeting's link once and no room of the calendar's own, and deleting the event ends the meeting
- Covers: save, events, remove

### S17 (R13)

- Given an event whose video meeting was a room of the calendar's own, in a workspace that has since gained an app that keeps meetings
- When its organizer turns the video off, saves, turns it on again and saves
- Then the event carries the new meeting's link and is joined there, no longer in the calendar's earlier room
- Covers: save, events

## Shared data

- Asks for **meeting@1**: An event's video meeting is made in the workspace's meetings app, such as Meet, so people join it there and it ends with the event
