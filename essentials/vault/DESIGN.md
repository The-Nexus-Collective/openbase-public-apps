# Vault design guide

Vault looks and behaves like every other OpenBase.one app. It has no visual identity of its own. People trust it because every screen is finished, says plainly what is happening, and is organised the same way each time.

This guide covers structure, states and wording. Fonts, colours, corners and spacing belong to the OpenBase.one shell and are not set here. Everything is built from `@openbase/app-sdk/ui`.

## Principles

1. **Part of OpenBase.one.** No illustrations, no shield or safe artwork, no colour of Vault's own.
2. **Colour only carries meaning.** Danger for destructive or blocked, warning for "rotate the key", success for "verified". Nothing else is toned.
3. **One main action per screen.** Everything else goes in the page header or a "More" menu.
4. **Read first, edit second.** Opening something shows it. Changing it is a separate step.
5. **Problems appear where the person is looking.** A field's problem goes under that field (`error`), not in a banner at the top. Banners are for things that concern the whole page.
6. **Every state is designed.** Loading, empty, wrong input, blocked and interrupted states are part of each screen.

## Screens

### Create the master password

Two steps in one card.

- **Step 1, what it is.** Three facts, each a bold line with one muted line under it: one password opens everything; it never leaves this device; nobody can reset it. One button: "Continue".
- **Step 2, choose it.**
  - "Master password" field with the cursor in it.
  - Strength under the field: a `Progress` bar, a word ("Too short" below 14 characters, then Weak, Fair or Strong) and the character count.
  - Help line: "At least 14 characters. Four random words work well." No rules about symbols or capitals. The encryption code already refuses anything shorter than 14.
  - "Type it again" field. A mismatch shows under this field: "The two passwords are different."
  - Checkbox: "I understand that nobody can recover this password for me."
  - Button "Create master password", enabled when the password has 14 or more characters, both fields match and the checkbox is ticked.

### Unlock

- Subtitle of the page: "Locked".
- One card: heading "Unlock Vault", the "Master password" field with the cursor in it, the "Unlock" button. Enter submits.
- A wrong password shows under the field: "That password is not right. Try again." The field is cleared and stays enabled, so the cursor stays in it. Any other failure, such as a profile that belongs to another account, shows as a danger banner instead.
- Muted line under the button: "Locks again after 5 minutes without activity, or when you leave OpenBase.one." The time is the one chosen under More › "Lock after inactivity" (1, 5, 10 or 30 minutes, 1 or 4 hours, as in Vault for Mac; 5 minutes by default), kept in the person's own preferences record, so it survives a reload and follows them to other browsers, and written in the person's language.
- When Vault locked itself, an info banner inside the card says so: "Vault locked itself after 5 minutes without activity. Saved items are safe; unsaved changes were not kept." After leaving OpenBase.one it starts "Vault locked itself when you left OpenBase.one." instead. Pressing "Lock" shows no banner.
- While the profile loads, the card shows a progress bar and no fields. A failed load shows a danger banner with the reason.

### Vaults and items

- The OpenBase.one side panel already lists every vault, so the page does not repeat that list beside the items. The start page lists the vaults; a vault's page lists its items, and the open item sits in a panel on the right.
- **Page header:** the vault's name as title, "Shared with N people · You are the owner" as subtitle. Actions: "New item" (primary; "New vault" on the start page), "Share", "More", "Lock". "More" holds "New vault", "Change picture", "My fingerprint" and "Lock after inactivity". "Rotate key" lives in the warning banner, because it only exists while rotation is required.
- **Vault row:** name, then who can see it ("Only you", "Shared with 4 people", "From Marta · verify to open"). "Rotate key" with a marker when rotation is required.
- **Item row:** a login shows the first letter of its title where Vault for Mac shows a website icon, other items their type's icon; title, then username, "Login" or "Secure note". On hover, "Copy username" (`quickActions`). The row menu also holds "Duplicate", "Move to" and "Copy to" (below). The web Vault fetches no website icons: an app page shows only platform files, and asking a site or an icon service for each icon would tell it which sites the person stores. Passwords are not offered on the row: a row action would hand every password in the list to the shell, and today only the open item's password leaves the app.
- **Search** sits above the items and searches the open vault over the fields Vault for Mac searches (title, username, websites, notes, tags, type, section titles, field labels and visible values, never hidden ones); items whose title matches come first. Beside it: "Category", "Tag" (tags grouped across upper and lower case, with counts, shown when the items have tags), "Favorites only", "With a passkey", "Archive" and "Sort" (Title, Date modified, Date created or Recently opened, ascending or descending; Recently opened starts newest first and puts items never opened last, as in Vault for Mac; titles sort in the person's language; the choice is kept in the person's own preferences record, like the idle limit).
- **All items** (`/items`) lists the items of every vault whose owner is verified, with the vault's name on each row and the same search, filters and sort. A vault whose owner is not verified yet says so in a banner. Pressing an item opens it in its vault (`/vaults/:id/items/:item`). While no search or filter is set, "Recently opened" lists up to 10 of the items the person opened last, newest first, above all items. The web Vault remembers the last 100 items opened (their record IDs only), sealed under a key derived from the person's private key into their own preferences record, so the server and admins never see which items they open; it is saved a moment after opening, and a failed save is not shown.
- **Duplicate, Move to, Copy to** sit in the open item's "More" and in the row menu, as in Vault for Mac: "Duplicate" saves "<title> copy" in the same vault and opens it; "Copy to" saves the item into another vault, encrypted with that vault's key; "Move to" asks first ("Move “Bank” to Work?", with the item history staying behind in Recently deleted), saves into the target and then deletes the original. If that delete fails both copies stay and a warning banner says so. Vaults that are view only or paused for key rotation are listed but disabled with the reason.
- **Archive:** an "Archive" checkbox beside search shows the vault's archived items instead of the others, and search then searches the Archive. An open item offers "Archive" or "Restore item" beside "History"; an archived item says so in a banner. Archived items stay out of the item list and its search, categories and filters.
- **Watchtower** (`/watchtower`) checks the items of every vault whose owner is verified, as Vault for Mac does: reused, weak, unsecured websites, weak passwords next to passkeys, expired and expiring items (30 days), duplicate logins (same website and username), inactive two-factor authentication and passkeys available, each a section with a count. The two site lists ship with Vault (`src/watchtower-sites.json`, refreshed by `desktop/watchtower-sites.mjs`), so no site is asked which websites a person stores; their source and licence sit under the section. A row opens the item; its menu also ignores the alert, or every alert of the item, and on ignored rows ("Show ignored alerts") restores them. An open item shows one banner per alert with "Set up two-factor authentication", "Change password on website" or "Open website", and "Ignore alert"; ignored alerts sit in one banner with "Restore all alerts for this item". Ignoring is sealed in the item (`ignoredAlerts`), so every member sees it and only owners and editors change it. Breached passwords and passkeys removed members could use stay in Vault for Mac: an app page makes no network calls, and the page says so.
- **Damaged item:** stays in the list as "Damaged item · Could not be decrypted", and pressing it asks whether to delete it.

### One item

- Opens as a side panel beside the list. While reading, the list stays usable (`modal={false}`). While editing, the panel blocks the list and cannot be dismissed by a click outside or Escape (`modal` and `dismissible={false}`), so a click outside or Escape does not discard unsaved input. The lock boundary is separate: switching tabs immediately locks Vault and clears draft and setup input rather than retaining plaintext. An import can finish an already-submitted batch, but must not submit another batch after lock.
- The read view follows live changes: when someone else changes the open item, the panel shows the new values, and it closes when the item is deleted.
- Anything revealed with "Show" is hidden again whenever another item is opened, created or saved.
- Notes keep their line breaks and have their own "Copy".
- At the end, "Last modified" and "Created" with date and time in the person's language, as Vault for Mac shows them.
- Fields are rows built from `Stack` and `Text`: a muted label above the value, the action on the right.
  - Username: "Copy".
  - Password: hidden, with "Show" and "Copy".
  - One-time code: the code in two groups with the seconds left, "Copy".
  - Website: "Open".
- A muted last line says when it was changed.
- "Edit" switches the panel to the form. "Save" and "Cancel" return to the read view. "Delete" lives in the edit view and always asks first. Someone who may delete but not edit sees "Delete" in the read view.

### Checking a fingerprint

One block, the same wherever one person's key is trusted (opening a shared vault, inviting a member). Key rotation checks several people at once, so it lists each name with their fingerprint and has one checkbox for all of them.

1. Heading that names the person: "Check that this vault is from Marta".
2. One muted line on how to compare: ask them to open More, then My fingerprint, and read it out on a call or in person.
3. The fingerprint in groups of four, with `numeric` text.
4. Checkbox: "I compared it with Marta and it matches."
5. The action ("Open vault", "Grant access", "Trust this key"), disabled until the box is ticked, and "Not now".

A changed key blocks access with an error for the rest of the session. A way to compare and trust the new key is not built; it changes what Vault trusts, so it needs its own security review.

## States every screen needs

| State | What the person sees |
|---|---|
| OpenBase.one client too old | Empty state: "Update OpenBase.one to use Vault", with the reason |
| Profile loading | Progress bar, no fields |
| Wrong master password | Message under the field |
| Locked by itself | Info banner on the unlock card |
| No vaults | Empty state "No vaults yet"; "New vault" is in the page header |
| No items | Empty state "No items yet"; "New item" is in the page header |
| No search results | Empty state that says how to widen the search |
| Shared vault not yet verified | Row says "verify to open"; opening shows the fingerprint block |
| Rotation required | Warning badge on the row, warning banner in the vault with the next step |
| Rotation running | Progress with "Re-encrypting 12 of 80 items" |
| Damaged item | Row in the list, delete only |

## Wording

- Say what the click does: "Create master password", "Unlock", "Open vault", "Grant access".
- No internal terms on screen: not "encrypted profile", "key metadata", "grant". Say "master password", "vault", "access".
- Error messages say what happened and what to do next, in one or two short sentences.
- Sentence case everywhere.

## Do and don't

- Do put the cursor in the master password field when the screen opens.
- Do keep one primary button per screen.
- Do use the fingerprint block unchanged wherever one person's key is trusted.
- Don't add artwork, icons in coloured circles or a Vault accent colour.
- Don't open an item straight into an edit form.
- Don't show a field's problem in a page banner.
- Don't require symbols, capitals or digits in the master password.

## Open points

- **Strength estimate.** `src/strength.ts` scores by length, variety and repeated characters. A password that is one unit repeated is scored as that unit. It knows no dictionary, so a long common phrase can score higher than it deserves. A library such as zxcvbn would fix that at the cost of a dependency.
- **Kit gaps.** The kit has no monospace text for fingerprints, a list row cannot show a vault's coloured picture, and the password field has no Show and Hide. All three need shell work. Until then the master password cannot be shown while typing; an item's password can, because the read view draws it as text.
- **Trusting a changed key.** See "Checking a fingerprint".
- **Not verified on screen.** The screens were built from this guide and pass the type check and tests, but nobody has looked at them in a running OpenBase.one shell yet.

## Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-11-18 | Vault has no visual identity of its own | The owner chose "just part of OpenBase.one"; the shell owns fonts and colours |
| 2026-11-18 | Master password setup is two steps with an acknowledgement checkbox | The setup screen looked unfinished; other managers state at setup that the password cannot be recovered |
| 2026-11-18 | Minimum 14 characters, passphrase advice, no composition rules | The encryption code already requires 14; random words are easier to remember than symbol rules |
| 2026-11-18 | No vault list beside the items | The OpenBase.one side panel already lists the vaults |
| 2026-11-18 | No "Copy password" on item rows | It would send every listed password to the shell |
| 2026-11-18 | Items open read-first in a side panel | Avoids accidental edits; copying is the common task |
| 2026-11-18 | One fingerprint block reused everywhere | Four places showed it with different wording |
