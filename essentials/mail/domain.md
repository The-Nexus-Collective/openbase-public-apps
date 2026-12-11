# Domain

Design version 5, status: confirmed.

Mail for every person in the workspace: read, search, sort and answer the mail of their own mailbox and of the shared mailboxes they belong to, write new mail with attachments, answer calendar invitations that come by mail, and keep a signature and a few personal preferences. The mail itself stays in the OS mailboxes; the app keeps only each person's settings and the files they opened or attached.

## Rules

- **R1** A person's mail settings are theirs alone: nobody else reads or changes them.
  - Enforced by: settings.access
- **R2** Undoing a send is possible for at most 30 seconds.
  - Enforced by: settings.undoSeconds
- **R3** Mail goes only to valid addresses and to at least one recipient.
  - Enforced by: send
- **R4** The same send handed over twice goes out once.
  - Enforced by: send
- **R5** Kept attachments belong to the person who opened them and change only through the app's actions.
  - Enforced by: files.access, files.writes
- **R6** Mail is reached only in the mailboxes the person belongs to; a person without a mailbox sees none.
  - Enforced by: overview, messages, message
- **R7** Bookings are recognised only in mail the person can read, kept as their own, and reach only their own calendar; the AI reads a mail at most once and not at all until the person said yes to it.
  - Enforced by: bookings, addBooking, removeBooking, hideBookings

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1)

- Given a person saved a signature
- When a colleague lists the mail settings
- Then the colleague sees none of them and cannot change them

### S2 (R2) - refused

- Given no settings
- When a person sets 45 seconds to undo a send
- Then the setting is refused

### S3 (R3) - refused

- Given a person writes a mail
- When they send it to something that is not an address, or to nobody
- Then nothing is sent and they are told why
- Covers: send, saveDraft

### S4 (R6)

- Given a person without a mailbox
- When they open their mail, a folder, starred mail, a search, a mail, a conversation or a draft
- Then they see no accounts and every folder or mail is refused as not theirs
- Covers: overview, messages, starred, search, message, thread, draft

### S5 (R6) - refused

- Given a person without a mailbox
- When they mark, move, delete mail, discard a draft, open an attachment or answer an invitation in a folder that is not theirs
- Then each change is refused
- Covers: flag, move, remove, discardDraft, openAttachment, respond

### S6

- Given a person types into a recipient field
- When they type a name
- Then they get matching people with their addresses, at most eight
- Covers: suggest

### S7 (R5)

- Given a person
- When they try to write a kept attachment record directly
- Then it is refused

### S8 (R4) - refused

- Given a person without a mailbox
- When they send the same mail twice with one key
- Then both answers are the same refusal and nothing goes out
- Covers: send

### S9 (R7) - refused

- Given a mail in a mailbox the person does not belong to
- When they ask for its bookings, put one in their calendar or hide them
- Then each is refused and nothing is read or written
- Covers: bookings, addBooking, hideBookings

### S10 (R7)

- Given a booking that was never put in the calendar
- When the person takes it out of their calendar
- Then nothing changes and the answer says nothing was removed
- Covers: removeBooking

### S11 (R7) - refused

- Given bookings another person kept for their mail
- When they write kept bookings directly or a colleague lists them
- Then writing is refused and the colleague sees none
- Covers: bookings
