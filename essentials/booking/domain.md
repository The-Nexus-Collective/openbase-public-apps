# Domain

Design version 1, status: confirmed.

Booking lets workspace members publish personal booking pages backed directly by calendars they lend to the app (ADR 0096). Visitors open `/b/<handle>` or `/b/<handle>/<slug>` without signing in, pick a live free slot, and book immediately: the event lands on the host's calendar with an invitation to the guest, optional video room links are created through OS Meetings, confirmation and reminder mails go out in the guest's language, and the guest receives a secret link `/m/<token>` to cancel or reschedule.

## Rules

- **R1** Visitors only see active hosts and active event types; inactive hosts and inactive event types are hidden from public pages.
  - Enforced by: page, hosts.active, eventTypes.active
- **R2** Each member has at most one host profile with a unique handle, and each host's event types have unique slugs.
  - Enforced by: saveHost, saveEventType, hosts.unique(handle), eventTypes.unique(host,slug)
- **R3** Free slots respect the host's weekly hours in the host time zone across DST transitions, step, notice, horizon, buffers, lent busy calendars, and existing 5-minute holds across all of the host's event types.
  - Enforced by: slots, holds.unique(host,cell)
- **R4** Two concurrent bookings for overlapping buffered intervals on the same host never both succeed; holds and the booking commit atomically, and retrying book with the same requestId returns the existing booking without a duplicate.
  - Enforced by: book, holds.unique(host,cell), bookings.unique(requestId)
- **R5** Guest bookings are private to the host owner, workspace admins, and the app; visitors and other members cannot read bookings, and the raw manage token is readable only by the app.
  - Enforced by: bookings.access, bookings.manageToken, bookings.unique(tokenHash)
- **R6** A guest holding the valid manage token can look up, reschedule, or cancel their booking; an invalid token reveals nothing, and cancelling releases holds and removes the calendar event.
  - Enforced by: lookup, cancel, reschedule
- **R7** Only signed-in members can inspect their calendars, configure their host profile, manage their own event types, cancel their own bookings, and read the public address.
  - Enforced by: myCalendars, saveHost, saveEventType, deleteEventType, cancelBooking, publicAddress

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

- **S1** (R1) Active host and active event type visible to visitors; inactive event type hidden.
- **S2** (R2, refused) Duplicate handles and duplicate event-type slugs are refused.
- **S3** (R3) Slot engine handles DST switches, all-day events, transparent/cancelled events, notice/horizon, and cross-type buffers.
- **S4** (R3, refused) Invalid date ranges (> 45 days) and unlent calendars are refused cleanly.
- **S5** (R4) Booking creates holds, calendar event, confirmation mail, reminder timer, and retries safely with the same `requestId`.
- **S6** (R4, refused) Concurrent/overlapping bookings collide on 5-minute holds (`409 slot_taken`).
- **S7** (R5) Host owner and admin read bookings with `manageToken` masked.
- **S8** (R5, refused) Visitors and other members cannot read bookings or `manageToken`.
- **S9** (R6) Guest looks up, reschedules, and cancels a booking via manage token.
- **S10** (R6, refused) Invalid manage token returns 404 on lookup, cancel, and reschedule.
- **S11** (R7) Member actions (`myCalendars`, `deleteEventType`, `cancelBooking`, `publicAddress`) work for the host.
- **S12** (R7, refused) Visitors and non-owner members are refused member actions and cross-host edits.
