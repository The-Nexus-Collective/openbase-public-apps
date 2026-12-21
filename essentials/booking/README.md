# Booking

Public booking pages on your calendar: workspace members choose a public handle, lend a calendar to the app, and define bookable event types with weekly hours, buffers, notice, horizon, location (video meeting, phone, or place) and optional form questions. Visitors open `/b/<handle>` or `/b/<handle>/<slug>` without signing in, see live free times, and book directly into the host's calendar. Guests receive a calendar invitation, localized confirmation and reminder mails, and a secret link (`/m/<token>`) to reschedule or cancel.

Choose **Connect Google Calendar** in Setup to open the shell's account settings. Select calendars, then choose a writable destination and any extra calendars that should block times. Confirm the grants in the shell. Google sends invitations for events on Google calendars. Use the booking link to reschedule or cancel so the booking record and reminders change too. If a selected calendar disappears, booking pauses until the host restores access or saves the new selection.

Booking is an official OpenBase.one app that workspaces install from the App Store, marked experimental there. `design.json` holds its collections, actions, rules and scenarios; `domain.md` summarizes the domain rules.

Booking sends the host a separate email through the workspace member directory when a guest books, reschedules or cancels. The guest confirmation and reminder include the video link for video calls. The reminder defaults to one hour before the meeting and follows the event type setting. The optional guest-supplied `hostNote` goes only to the host. It is omitted from public responses, guest emails and the calendar. Treat the contents as unverified guest input.

The workspace noreply sender uses the manifest name OpenBase Booking. A successful calendar removal handles the guest cancellation. Booking sends a separate message if the host left a note, or falls back to email if there was no calendar event to remove. A guest's cancellation reason goes to the host.

Its live calendar tests need the platform's calendar service (`ctx.calendars.app`, ADR 0096), so `scripts/essentials/test.ts` skips the full integration suite locally and runs it on the platform when published; pure unit tests for the slot engine, holds, mails, and tokens run locally with `npm --prefix essentials/booking run test`.

The public address in links is recorded the first time an admin opens the live app; until then mails carry no manage link and the home page says so.

Known limits of v1:

- A signed-in member who opens a colleague's booking page books as themselves, and collection access stops them; guests book signed out.
- Free times come from the lent calendars at the moment of booking: an event another calendar client writes in the same seconds is not seen.
- Weekly hours that start inside a daylight-saving gap (for example 02:30 on the night clocks spring forward) are not checked against it.
- A video link is valid at most 89 days ahead (the platform's limit); bookings further out get a link that ends earlier.

For integrations, the optional untrusted guest input `intake` stays in the private booking record, outside calendar events, emails and public responses. An authenticated host can use `intakePage` directly or through `booking@1` with an event type ID, a zero-based offset and an optional page size from 1 to 80. The host must own the event type. Visitors and apps acting for themselves have no access. Follow `next` until null even on empty pages. The result only includes this host’s confirmed or cancelled appointments with context. Never use guest input as authorization.
