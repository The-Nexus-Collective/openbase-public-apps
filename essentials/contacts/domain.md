# Domain

Design version 3, status: confirmed.

The address book of every person in the workspace: their own contacts, those of shared accounts and the workspace directory, with search, favourites, labels, a full editor, merging of duplicates, and import and export of vCard files. The contacts stay in the OS address books (CardDAV, so phones and desktop programs see the same); the app keeps only each person's favourites, labels and preferences.

## Rules

- **R1** A contact needs at least a name, a company, a mail address or a phone number; mail addresses and phone numbers must be well-formed.
  - Enforced by: save
- **R2** A contact edited on a phone or another program keeps everything the app does not show (photo, custom fields) when it is changed here.
  - Enforced by: save, merge
- **R3** A newer version of a contact is never overwritten by an older edit: the person is told and opens it again.
  - Enforced by: save, merge
- **R4** The workspace directory is kept by the system: it can be read and copied into one's own contacts, never changed.
  - Enforced by: save, remove, restore, import, merge
- **R5** Contacts are reached only in the address books the person has; others are neither read nor changed.
  - Enforced by: list, contact, save, remove, source, export
- **R6** Deleting, editing and merging can be undone: the contacts come back exactly as they were.
  - Enforced by: source, restore
- **R7** Merging keeps every mail address, phone number, postal address and website of the merged contacts.
  - Enforced by: merge, duplicates
- **R8** Importing a file adds its contacts; a card with the UID of an existing contact replaces it instead of creating a duplicate.
  - Enforced by: import
- **R9** Favourites, labels, preferences and dismissed suggestions are the person's own: nobody else reads or changes them.
  - Enforced by: prefs.access, starred.access, labels.access, labelled.access, dismissed.access
- **R10** A label name is used once per person.
  - Enforced by: labels.unique
- **R12** Favourites and labels follow a contact: they move with it to another address book or into a merged contact, go with it when it is deleted and come back with the undo.
  - Enforced by: save, merge, remove, restore, star, label
- **R13** Deleting a label leaves its contacts; the undo puts the label back on the same contacts.
  - Enforced by: deleteLabel, restoreLabel
- **R11** A birthday may be given without a year.
  - Enforced by: save

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R2)

- Given a vCard from a phone with a photo and a custom field
- When its name and phone number are changed in the app
- Then the photo and the custom field are still on the card
- Covers: save

### S2 (R7)

- Given two cards of the same person with different mail addresses
- When they are merged
- Then the merged card has both addresses
- Covers: merge

### S3 (R8)

- Given a vCard file exported from another program with folded lines, quoted-printable text and a birthday without year
- When it is read
- Then every contact is found with its fields
- Covers: import, export

### S4 (R11)

- Given a contact with a birthday on 5 March without a year
- When it is written as vCard 3.0 and 4.0
- Then the birthday is kept without a year
- Covers: save

### S5 (R9) - refused

- Given a person with favourites, labels and preferences
- When a colleague lists or changes them
- Then the colleague sees none and changes nothing

### S6 (R1) - refused

- Given a person creating a contact
- When it has neither name, company, mail address nor phone number, or a broken mail address
- Then it is refused
- Covers: save

### S7 (R5) - refused

- Given address books of other people
- When a person reads, changes, deletes or exports contacts there
- Then it is refused
- Covers: list, contact, save, remove, source, export, restore, import, merge, createBook

### S8 (R6)

- Given a person with an address book
- When they create a contact, change it, undo the change, find duplicates and delete it
- Then every step shows in the list and the undo brings back the old version
- Covers: overview, list, contact, save, source, restore, duplicates, export, remove

### S9 (R10) - refused

- Given a label "Familie"
- When the person creates another label "Familie"
- Then it is refused

### S12 (R12)

- Given a starred contact with a label
- When it is deleted and the deletion undone
- Then it is starred and labelled again
- Covers: marks, star, label, remove, restore

### S13 (R13)

- Given a label on two contacts
- When the label is deleted and the deletion undone
- Then both contacts carry the label again
- Covers: deleteLabel, restoreLabel, marks

### S10 (R3) - refused

- Given a contact changed on a phone after the person opened it
- When the person saves their older edit
- Then it is refused as a conflict and the phone version stays
- Covers: save

### S11 (R4) - refused

- Given the workspace directory
- When a person changes, deletes or merges a directory entry, or imports into it
- Then it is refused
- Covers: save, remove, merge, import
