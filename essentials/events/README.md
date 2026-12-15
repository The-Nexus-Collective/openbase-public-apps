# OpenEvents

Events with a public page, reservations and mail. Organizers create an event
and design its page by telling their OpenBase.one assistant what they want
("dark and festive, the date huge, a question about food"); the assistant
hands it to the app's designer agent, which answers with a new version of the
landing page and its reservation form. The app has no chat of its own and no
section editor: the page tab is the preview, pointing at an element in it
aims the next request at it, and the assistant shows each new version as a
live card. Visitors can reply, reserve seats or join a waiting list.
Ticketed events also support check-in at the door. OpenEvents is an official
OpenBase.one app that workspaces install from the App Store.

## Creating and running an event

Search the agenda by event or venue. Upcoming and past events include drafts.
The Drafts filter shows all unpublished events. Visitors see only upcoming
published events.

Choose Alpine, Bloom, Midnight or Citrus when creating an event. In **Page →
Themes**, applying a theme creates a new version with the event details,
registration questions and button wording. Custom sections stay in the
previous version. A published page only changes when you publish a version.
The cover in **Details** takes precedence over the theme illustration and
also appears in link previews.

Choose **Simple RSVP** or **Ticketed event** when creating an event or in
**Details → Registration type**. The app starts new events with a simple
yes/no invitation. Ticketed events show a QR code and booking code and
enable Check-in. Switching modes takes effect immediately and preserves the
form, guest list, answers and existing private links. It sends no new mail.

Older single-option invitations with an attendance question, no listed price
and no prior bookings default to simple RSVP. The first reply saves the
mode. Existing tickets and API creations without a mode keep ticketed behavior.

Two-option questions use tappable choices. A new reservation opens from the
confirmation, even when mail
is unavailable. A duplicate request never gets a code or private link.
Confirmed guests can add the event to Google Calendar. The link includes
the event title, venue and times. If there is no end time, it proposes one
hour. The guest can adjust it before saving.

In **Guests**, use **Columns** to show or hide guest details and individual
questions. Drag headers and resize columns on desktop. Save a named view for
each task from **My guest list**. Each person's layouts and last selection
are saved per event. Open a row for all its replies, including private
registration variants shared with the event team. Organizers can export
the filtered rows with just the visible columns in display order.

**Check-in** accepts a scanned code or a search by name
or email followed by an explicit check-in. Recent arrivals appear below.

## Registration variants

In **Registration**, choose a full name or separate first and last names.
Keep a single form or add named variants. The first variant uses the existing
public event URL. Each additional variant has a separate link to the same
event. Assign questions to one or more variants. A question and all its
conditions must be available together. Preview the selected variant on a
phone or computer, save a draft and publish the version from **Page**.

Guests see only the form for their link. All variants share the guest list,
seat limits and waiting list. By default an email address can register once. **Guests**
can filter by variant. The CSV includes the variant and separate names when
used, with empty cells for questions that were skipped.

Enable **Register without email** to collect names and answers only on public
and private links. Guests see their confirmation on screen and can open and
save their reservation link. Each submission is separate, even for identical
names. New reservations receive no emails or reminders. Existing reservations
keep their addresses and links. Invitation-only links still require email
verification. **Hide the number of remaining seats** hides counts on guest
pages and keeps capacity checks, sold-out messages and organizer totals.

Anyone with a private link can forward it. For **Invitation only**, enter
allowed addresses under **Published links** and share the link. A guest
requests a code from the page. The shared mailbox sends it to the invited
address. Codes expire within 30 minutes. Updating the list or replacing a
link changes access immediately. It does not change existing bookings.

The public event record contains only the default form in `page`. The app,
organizers and admins can read the complete `registrationForm`, translation
dictionary and `registrationLinks`. Both `page` and `reserve` resolve
`entry` on the server and require matching `email` and `proof` for restricted
invitations. Keep shared page copy suitable for all guests.

## The page

A page is data, never code (`shared/doc.ts`): a tree of allowed elements
(text, headings, lists, links, buttons, inline SVG, pictures of the event)
with classes and a stylesheet, plus slots the app fills with live content:
`cover`, `registration` (the form), `tickets`, `countdown`, `fact` (title, date, venue,
seats left, …), `map` and `resend`. The form's own questions (text, long
text, choice, checkbox) are part of the page.

Describe follow-up questions and restricted choices to the designer and try
them in the preview. Each version stores optional `showIf` conditions on a
question and `optionRules` on individual select options. Each condition names
an earlier select or checkbox in `question` and compares `equals` with its
original option string or boolean value. All conditions must match. A hidden
checkbox cannot satisfy a condition, even one checking for false. The preview,
public page and reservation action use the same rules. They clear hidden
answers and select a sole remaining option. A direct request with a disallowed
choice fails validation. Invalid references must be corrected before saving.

Whatever the agent answers is cleaned before it is kept: unknown elements are
drawn as plain containers, event handlers are dropped, links go only to
anchors, http(s), mail and phone, the stylesheet loses imports, fonts and
pictures from elsewhere, and every page has the reservation form. The agent
may send only the parts of the page that change (`css`, `body` or `form`) and
leave out the rest to keep them as they are. An answer outside the answer
format gets one repair round while enough of the run budget remains. When the
colours are unreadable (text, buttons or fields below 4.5:1 contrast) or the
page is empty, the agent gets one more round to fix it; an empty page after
that fails the request. Pictures come from the organizer (attached in the
assistant chat and handed over with `addPicture`) or are made by the image
model, up to three per request, in parallel
and optionally following pictures of the event. The agent sees the event's
pictures, the organizer's first. A run must end within the platform's two
minutes: pictures are left out when the page took too long, and a request
still working after four minutes counts as failed.

`shared/render.ts` draws the page in three modes: `edit` (the preview in the
editor, elements pickable), `live` (the visitor's page, in a canvas)
and `static` (the server-rendered page for search engines and link previews,
with title, description, canonical address, Open Graph and schema.org
`Event` data).

Organizers can also change the text on buttons that lead to the form and
the submit button directly from the Page tab. Changing the first label
updates all links to the registration section. Leaving it alone preserves
different labels on the page. A waiting list keeps its own submit label.

Each request is a numbered version in `designs` with the instruction, the
reply and what the agent changed. Any version can be previewed, restored as
the newest or put live. An unpublished event always shows its newest version;
a published one keeps the version put live until another is.

`examples/cursor-workshop.ts` is a page at the level the agent aims for, in
the page format alone; `npx tsx examples/render.ts <dir>` draws it with the
renderer and takes desktop and mobile screenshots (needs Chrome).

## Languages

The language in Details is the original. Publishing starts a background
translation of the public copy into the other supported languages (English,
German, Polish and Norwegian Bokmål). An hourly job picks up existing
upcoming events in small groups. There is no model call on a page visit.
Only current text from the page, form, event and visible tickets goes to
the model. It receives no reservations, guest answers, styling or links.

Visitors see a complete translation matching their browser preferences
or the original. Signed-in users start with their account language.
The language selector keeps the form values. Every language shares the
same URL, ticket inventory, booking list and answer values. The chosen
language follows the reservation to its mail and management page.

Organizers can open **Page → Languages** to correct live translations or
retry missing text. Identical source text shares one correction. Changing
the original reuses unchanged text. Search previews use the original.

## Event team

Open **Event team** on an event to add a workspace member or invite a guest
by email. Viewers can read this event's guest list, contact details and
answers. Managers can also change event details and tickets, check people
in, cancel reservations and resend mail. Workspace organizers manage access,
design pages and export CSV. Removing an event grant leaves any independent
workspace role in effect. External guests sign in through the platform's
guest invitation and need no workspace membership.

The team list uses the profile name, then the address entered when inviting
someone to this event. Only organizers and admins see invitation addresses.
Removing access clears the saved address. Earlier invitations without a saved
address show a role label until a profile name or a new invitation is available.

## Data

| Collection | What it holds | Who sees it |
|---|---|---|
| `events` | Title, time, place, the live page and its version, registration open or closed, waiting list, seats per reservation, SEO fields | members; visitors only published ones |
| `designs` | Versions of the page: instruction, reply, page, changes, cost | organizers, admins |
| `pointers` | The element of a page an organizer points at in the preview | that organizer |
| `ticketTypes` | Tickets of an event: name, price text, capacity, sales end, hidden | like their event |
| `assets` | Pictures of an event, uploaded or generated | like their event |
| `guestViews` | Column layouts for one event | their creator only |
| `eventTeams` | People with view or manage access for one event and the field labels for guest answers | organizers, admins and the named people |
| `registrationProofs` | Temporary verification code, link, address and expiration | app only |
| `reservations` | Guests: name, registration variant, email, seats, status, code, answers, check-in, mail state; the secret of the guest's link is read only by the app | organizers, admins and this event’s team |
| `exports` | CSV exports of a guest list | the person who asked |
| `settings` | Public address, the mailbox to send from, who hears about reservations, the shared mailboxes the app found | members read, organizers write |

## Actions

| Action | Effect | What it does |
|---|---|---|
| `page` | read, public | The page model of a published event with tickets and seats left. |
| `reserve` | write, public | Reserves seats (consent required for visitors) or puts the guest on the waiting list; the same address again mails the existing reservation instead. |
| `requestRegistrationCode` | write, public | Send an invited address a temporary code. |
| `editRegistration` | write | Save registration questions, variants and name fields as a page draft. |
| `setRegistrationAccess` | write | Replace the invitation list or rotate the access link for a variant. |
| `lookup` | read, public | A guest's reservation by the secret of their link. |
| `cancel` | write, public | Cancels by the secret of the link; refused after check-in. |
| `resendLink` | write, public | Mails a guest their link again; answers the same for unknown addresses. |
| `createEvent` | write | An event with one ticket and the starter page; with a brief the agent starts at once. |
| `ask` | write | A request to the designer agent, aimed at the element the person points at; one at a time. Shows the `design` widget (the version, live) in the assistant chat. |
| `designResult` | read | How a request turned out: working, ready with the designer's answer, or failed. |
| `addPicture` | write | Copies a stored file the assistant hands over (`f.document`) into the event's pictures, with what it shows. |
| `point` | write | Points at an element of the page, or stops; the editor's preview calls it on a click. |
| `editTranslations` | write | Correct translations on a published page or retry missing ones. |
| `editButtons` | write | Saves new wording for registration links or the submit button as a new version. |
| `applyTheme` | write | Save the chosen theme as a new draft with the existing form. |
| `restore` | write | Makes an earlier version the newest. |
| `goLive` | write | Publishes the event with a version of the page, or takes it offline. |
| `preview` | read | The page model of a version, for the editor. |
| `setEventAccess` | write | Add, change or remove a viewer or manager for this event. |
| `guests` | read | Guests, totals, tickets and the form's questions. |
| `organizerCancel`, `resendConfirmation` | write | Cancel a reservation for a guest; mail it again. |
| `checkIn`, `undoCheckIn` | write | Check a guest in by code (ok, already, waitlisted, cancelled, not found); take it back. |
| `exportGuests` | write | The guest list as CSV for the person asking. |
| `settings`, `checkMail` | read, write | The settings and the shared mailboxes the app can send from; have the app check them again. |

Organizer actions are for workspace admins and people with the `organizer`
role (admins hold it from the start).

`ask`, `addPicture`, `point`, `editButtons` and `restore` declare themselves `reversible`:
they only add a new version, picture or pointer and change nothing guests
see, so the assistant runs them without asking first, also after reading an
attached file. Only `goLive` puts a version in front of guests, and the
assistant asks before it when outside content is in the thread.

## Seats and the waiting list

An attendance question records a decline with zero seats and no admission
code. A companion question replaces the seat picker and books one or two
seats. Hidden follow-ups are discarded on the server. The guest list counts
hotel and travel requests per confirmed booking. Its filters and search
include answers. Each booking inherits access from its private event team.
The first invitation links older bookings to that team.

A seat is confirmed only together with a change of its ticket, against the
version the seats were counted on (`ctx.db.atomic`), so the last seat cannot
go twice. A full ticket puts the guest on the waiting list when the event
keeps one. Seats that become free (a cancellation, a ticket with more seats)
go to the waiting list in the order guests joined it. The designer never sets
a ticket below the seats already booked.

## Mail

Mail goes out from a shared mailbox the app is a member of: an admin adds the
app under Admin, Mail, Mailboxes. Until then reservations work and the guest
list shows who got no mail. Bookings without an address skip all mail.
For other bookings, each state (confirmed, waiting,
moved up, cancelled, declined) is mailed once, keyed by status, code and the last
request to send again. Reminders go out a day before the event. Confirmations
include an `.ics` file. Only ticketed events include a code and QR image.
Links point to the public address in the settings when it is https. At most 25 mails reach one external address a day (50 for an active workspace member).

## Pages for visitors

`server/pages.ts` renders `/` and `/e` (upcoming published events), `/e/<slug>` (the
event, for crawlers and link previews), `/sitemap.xml` and keeps `/r/<token>`
(a guest's link) out of search engines. The web app then shows the live page
in a canvas, where visitors reserve. The public list at `/e`, event pages
and reservation links open without the app navigation. The canvas handles
page anchors and form buttons locally so the visitor stays on the page.
Opening or copying a published event link uses the public HTTPS address
in Settings when configured, otherwise the app address.

## Test

```bash
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts events
```

The tests name the scenarios of `design.json` (`[S1]` …): visitor rights,
reservations racing for the last seats, the waiting list, mail sent once, the
secret link, the designer with scripted answers (versions, restore, the
cleaner, tickets), check-in, export and settings. `tests/format.test.ts`
checks the page format and renderer without the platform.
