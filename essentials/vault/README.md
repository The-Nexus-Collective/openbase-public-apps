# Vault

An implementation of personal and shared encrypted vaults for
OpenBase.one. Login and secure-note contents are encrypted on the client;
master passwords and plaintext keys are never action inputs. The native UI
supports setup/unlock, vaults, search, favorites, password generation/copy,
owner/editor/viewer sharing, revocation and complete key rotation.

An essential app: published from this folder into the App Store by
`scripts/essentials/publish.ts`, marked experimental until an independent
security audit is done. Older shells refuse unlocking.

It speaks English, German, Polish and Norwegian, in the language each person
chose in OpenBase.one, English when they chose another language or none.
Mac interface dates, including Activity, use the app language and the Mac's
region. Built-in field labels follow the app language; user-entered labels
and other item text stay as entered.
The app is called Vault in every language. The personal vault made at setup
is stored with the name "Personal" and shown in the person's language; a name
the person typed is shown as typed. On the web, vault lists sort in the app
language, and template choice labels, import summaries and error messages
use that language. Imported names and values are kept as supplied; Vault
localizes only the defaults it adds when the export leaves a label blank.

In Vault for Mac, if an item changes while you edit it, compare your draft
with the current version before keeping the current version or explicitly
replacing it with your draft. If the item changes again, review the new
version before replacing it.

Vault on the web also preserves your draft when someone saves that item
first. Compare the current version with your draft, then choose
**Use current version** or **Save my version**. A newer change requires
another review before it can be replaced.

In Web Vault, “Sign in with” links follow a moved login when you can
still open its vault. Rotating a vault key does not change item modification
dates or the order of the modified-date sort.

On the web, switching away from the Vault tab locks it and clears unsaved
edits and setup input. Save before switching tabs. Keep the tab active while
importing. A batch that was already sent can still finish, but no new batch
is sent after locking. After you unlock, select the same import file and
destination vault to skip items already imported there. On the web, choose
each shared destination explicitly. Owners and editors can import into vaults
they can edit. If items from the export are already in Trash, import leaves
them there; use Restore to bring them back.

Search can find a login by type and find items by their websites, notes,
tags, and visible custom fields in Web Vault, Vault for Mac, and Chrome.
Passwords, one-time secrets and concealed values are not searchable.
Opening a saved site without a scheme uses HTTPS; explicitly saved HTTP
links are left unchanged.

In Web Vault, quick password generation never reuses a saved PIN recipe.
Editing a hidden multiline field lets you replace it without showing the
saved value. Item history shows when one-time codes and passkeys were present
without revealing their seeds or private keys.

In Web Vault, save a Secure Note with a title, then choose **Attach file**
on the saved entry. A single file up to 10 MiB can be attached whether or not
the entry contains text. Adding a file keeps the existing text, and editing
the text keeps the file. Open the entry and choose **Download file** to save
a local copy. The Mac app and Chrome extension keep existing item text
accessible but do not display the attachment. Copying an entry or sharing a
one-time snapshot does not include its file; moving an entry with a file is
not supported yet.

Vault encrypts the file on the unlocked device with a new per-file key. Its
original name, media type and key are sealed into the item record under the
vault key. The OpenBase file service receives an opaque binary filename and
ciphertext only, including during upload staging. Object storage holds the
ciphertext; record data and its historical copies hold the sealed descriptor.
The workspace service can see operational information such as encrypted
size, file and item IDs and upload timestamps. No plaintext is uploaded,
indexed or previewed. Backups and versions may retain ciphertext until their
respective retention cycles expire; live record purge does not erase
managed backups immediately. Unclaimed uploads are cleaned up by the file
service after a day. Deleting an item hides its attachment until the item is
restored.

Vault rechecks current access on reads and writes. It does not issue reusable download links for the attachment. Revoking a member blocks
new downloads, but cannot take back an earlier copy or key. During web key
rotation, the attachment descriptor is re-encrypted with its item; changing
the wrapping key does not require opening the blob. A downloaded file is
outside Vault and has the protections of its chosen local destination.

Web Watchtower does not flag localhost or private network addresses as
unsecured websites. Its warning still applies to public sites saved with
HTTP. After Web Vault confirms key rotation completed, it locks the retired
key immediately, even if the next refresh fails.

Vault on the web points you to the Archive when all items are archived.
If a profile fails to load, retry loading it; Vault only offers first-time
setup after confirming there is no profile. When this version cannot read
an encrypted item’s format, try a newer version instead of deleting it.

On Mac, use the arrows beside **Vaults**, **Tags** and **Categories**
to collapse or expand those sections independently. Collapsing a section
doesn't change the item or group you're viewing. Vault remembers the
sidebar layout on this Mac.

Vault for Mac keeps your personal vault at the top of the sidebar's vault
list, even if you rename it. Other vaults keep their existing order. This
does not change the selected vault or where new items are saved.

On Mac, choose **+** beside the Vaults heading to create a vault without
selecting an existing one. For an open vault, choose **Manage Access**
below the sidebar list or in that vault's context menu. The panel shows
the vault's icon, name and description, plus each person's current access.
Owners review who and what will change before confirming. Adding someone
still requires checking their key's fingerprint when it isn't already
verified. Only direct people and the existing owner, editor and viewer
roles are shown.

In Vault for Mac, owners can right-click a vault and choose **Edit Vault**
to update its name, icon and optional multiline description together. The
sidebar uses each vault's saved icon, or a default for older vaults. In Web
Vault, **More → Edit vault** still changes the name or picture and preserves
the description. These details are encrypted on the unlocked client in the
existing vault label. Older clients that predate descriptions can read the
name and icon, but may discard the description when editing the label or
rotating keys; update those clients before making either change.

On Mac, only the owner can choose **Delete Vault** for a shared vault;
the Personal vault cannot be deleted. Canceling the confirmation leaves it
unchanged. Vault blocks new access and removes existing share links before
finishing deletion. If it pauses while removing links, the owner can
continue from **Recently Deleted**. After deletion, only the owner can
restore the vault from there, for 30 days. This restores the encrypted
contents but not old memberships or links. If others held the old key,
rotate it before sharing again. Vault schedules permanent cleanup after
the recovery window. Downloaded and offline copies cannot be recalled.

In Web Vault, owners and editors can share a single item by link from the item
view: choose an expiry from 1 hour to 30 days, optionally limit the link to one
view, and optionally include the item's one-time password. The browser seals a
snapshot of the item under a fresh random key placed only in the URL fragment
(`#…`), so the server never sees the key. Recipients open the read-only link at
`/s/:id` without signing in; view-once links ask the recipient to press **Show**
before opening. Owners and editors see active shared links on the item and can
revoke them at any time, which purges the encrypted snapshot; removing a member
from a shared vault also revokes and purges the links they created there.

On supported web shells, explicitly confirmed owner fingerprints are
stored encrypted on this device and read only after unlocking. An unchanged
owner key does not need another comparison after locking; a changed key
still blocks access. Nothing is synced to a different device, and locking
still clears decrypted vault data and active keys.

In Web Vault, open **Search help** next to the filters for search operators
and exact-phrase matching. Opening or closing help keeps your search.

Web Vault shows the current one-time code and time left as soon as you open
an item. Eight-digit codes are displayed in two groups of four; Copy
puts the digits on the clipboard without spaces.

On the web, Recently Deleted names vaults with more than 500 restorable
items. Item and password history warn when the view is limited to 100
saved versions or when the underlying history scan can miss newer changes.

All Items and Watchtower on the web refresh changed vaults without reloading
unchanged vaults. Their decrypted rows are kept only in the open, unlocked view.

Web Vault shows save, delete, move, sharing, and rotation errors in the dialog
where you started the action. If only the copy step of a move succeeds, the
dialog tells you that the original remains and does not offer a duplicate retry.

Opening a vault on the web shows a loading indicator until its contents or
owner verification are ready. If opening fails, you can retry in the same view.

Select several items in Vault for Mac and choose **Archive Items** from
the selection menu. In the Archive, choose **Restore Items** to bring
selected items back. Items you can only view are left unchanged.

To compare your key fingerprint with someone who shares a vault, unlock the
workspace and choose **Vault → My Fingerprint** on Mac. It shows the same
public key fingerprint as the web app, not your password.

In Mac Vault, the workspace rail provides named buttons and announces the
selected workspace. Item-detail actions such as Copy, Reveal, and Open
are available without hovering.

On Mac, unlocking Vault from an SSH or command-line approval prompt only
approves that requesting prompt. Unlocking the main window is not a request
approval.

Removing a browser from Vault for Mac closes that browser's current
connections to Vault. Reconnecting requires a new approval.

When you choose **Unlock with Vault for Mac**, Chrome can finish the
request after its popup closes. Reopen Vault in Chrome to check the result.
A screen-lock notice describes the last lock. If the lock or workspace
changes during approval, start again. If Chrome cannot load the profile,
reconnect the workspace. If Chrome cannot verify the reply, use the
master password in Chrome. If no workspace matches, check the account
and workspace open in both apps. Never send anyone a password or key.

In the web app, live sharing and appearance updates refresh the open vault
without discarding an active draft. If access to the vault is removed, the
editor closes and the draft is cleared.

In Vault for Chrome, you can unlock another connected workspace with its
own master password while keeping your other workspaces open. A workspace
that fails to unlock remains available to retry or reconnect.

In Vault for Chrome, the one-time-code timer counts down each second
and uses the app language for seconds. Eight-digit codes are displayed in
two groups of four.

Chrome's on-page prompts follow the page's declared light or dark color
scheme and default to light on an unthemed page. Save prompts display the
hostname; saved website URLs and matching retain their actual origin.
New items show a confirmation that clears automatically.
A new login starts with the current website's origin, without its path or
query. Leaving New item or closing the popup keeps its unfinished draft
only while Vault remains unlocked in that browser session. Saving, locking
or disconnecting a workspace clears the draft.

Vault for Chrome does not promise to hide that the extension is installed:
inline fill and passkey integration can make its presence observable to a
website. This is a compatibility tradeoff. The extension's presence does
not grant the website access to saved items.

Vault for Chrome labels its on-page prompts for assistive technology in
your workspace language. Prompt errors are announced without moving focus
away from the page unless you are already interacting with the prompt.

Vault for Chrome offers to save a login when you submit a form with its
submit button or by pressing Enter in a field. In the save prompt, an edited
username must not already have a saved login for that site. If the prompt
cannot open Vault for unlocking, open Vault from the Chrome toolbar.

Chrome handles automatic passkey upgrades and requests for PRF or large-blob
extensions directly. Vault still offers to save ordinary passkeys and can
offer them through conditional sign-in. If a site does not set a timeout, its
conditional request can remain available while you stay on that page.

Create or use a passkey on the service's own sign-in page. The web Vault
lists and manages synced passkeys; it isn't a browser authenticator. In
Chrome, Vault shows the service and account and lets you choose a writable
vault or an existing login in that vault. The Chrome toolbar popup briefly
confirms the destination after the save. On Mac, enable Vault in Password
AutoFill and choose it in your browser's or app's passkey picker. Mac
passkeys work on that Mac immediately, and become available to other
unlocked Vault clients after Vault for Mac syncs them. The AutoFill prompt
names the selected destination and explains this delay. If the device's
own picker handles a request, it isn't saved to Vault automatically.

Vault seals the passkey with the item's vault key before sync; the service
receives only WebAuthn registration or assertion data, not the private key.
Keep the Vault client unlocked to use the passkey and choose a personal
vault unless the passkey is meant to be shared with vault members.

The Chrome secure-note form warns as you type if the complete item exceeds
7 KiB and keeps the draft intact. Shorten the title or note to save it.

On Mac, the new-item editor shows where the item will be saved. If you
start from All Items and more than one vault can accept it, choose a vault
before saving. Selecting an already locked workspace does not revoke Chrome
or terminal approvals for work that was already unlocked. CLI requests still
target the selected workspace and cannot read it while locked.

In Mac Vault, searching looks across the current workspace. Selecting a
sidebar view or switching workspaces clears the search. Item and vault names
sort using your account language.

In the Mac AutoFill list, choose another workspace from the workspace
picker to unlock it without using the previous workspace's AutoFill session.
Imports, passkey removal, and vault access changes refresh both AutoFill and
Watchtower when the operation finishes.

On Mac, choose **Settings → Security → Unlock with Touch ID or Apple Watch**
for the selected workspace. If it is locked, unlock it in the prompt first.
Choose **Turn on** to confirm. Your master password remains available.
After a manual unlock in Vault or Quick Access, Vault can also offer setup
once per workspace on this Mac. **Remind me in 30 days** waits for the first
eligible manual unlock after that time. **Don’t ask again** stops the offer.
You can still turn it on in Settings after either choice.

The command-line tool `obv` can also create, change and delete items and make
a vault with you as its only member, which needs Settings → Developer → "Let
the command-line tool change your vaults" (off by default) and one more
approval per terminal session; reading secrets stays approved on its own.
Sharing a vault, rotating its key and deleting it stay in the app.

Mac Vault shows SSH and command-line approval requests one at a time.
After you lock Vault by hand, Touch ID waits for you to choose it. The Mac
browser bridge requires a verified signed browser distribution; generic
Chromium uses the extension’s master-password unlock instead.

When the signed build supports it, you can register a physical security key
in Vault → Settings → Security after unlocking with the master password.
Use a FIDO2 key that supports the WebAuthn PRF extension, such as a
compatible YubiKey. Choose **Unlock with security key** on Mac, including
Quick Access, macOS AutoFill, and the Vault for Mac prompt that unlocks a
paired Chrome extension. Touch ID and the master password still work;
you don't need both the security key and Touch ID. Nothing is approved
when the prompt is cancelled or the key doesn't match.

Enrollment is local to this Mac and workspace sign-in. Vault stores a
locally sealed unlock identity and public credential identifiers, never
the hardware key's private material or the secret it returns. On a
restart, changed workspace sign-in, or when the usual master-password
interval runs out, use the master password and renew security-key unlock
in Settings. Removing a key there removes only that Mac's Vault setup,
not the key's other registrations.

**Signed-build prerequisite:** external-key PRF requires macOS 26.4 or newer.
The feature remains off in default builds. Before opting a signed build
in with `OPENBASE_VAULT_SECURITY_KEY=1`, enable the Associated Domains
capability in both Vault signing profiles and serve
`desktop/packaging/macos/vault-webcredentials.json` at
`https://app.openbase.one/.well-known/apple-app-site-association` with
`application/json` and no redirect. Verify the signed app and AutoFill
extension against a physical PRF-capable test key before rollout. The
template does not change domain or signing settings by itself.

When you choose **Unlock Vault** in a sign-in field, Chrome Vault opens
its own small window. Escape cancels. If Chrome blocks that window, Vault
tries its toolbar popup. You can also open Vault from the toolbar yourself.
After successful unlock the extension returns to the original field and
reopens its site-matched suggestions if the context still matches.
Choose a login to fill it, even when there is only one match. If the page,
frame or field changed while you were unlocking, Vault does not return to
a different form. Opening Vault from the toolbar still shows the full list.

On a Mac, click the Vault icon inside a sign-in field to ask a paired
Vault for Mac for matching logins. Opening the page or focusing a field
does not start the app. After an update, open Vault for Mac once and
connect from the Chrome toolbar so Chrome can recognize the pairing.
A later click on the field icon can reopen a closed Mac app in the
background. A manual Chrome lock still requires the explicit unlock control.

An open matching session works with any workspace selected in either app.
If Chrome already has suggestions, the icon can add matches from other
open Mac sessions without another prompt. Choose **Unlock other workspaces**
in the field menu to try the remaining workspaces without locking the first.
If one workspace qualifies, Vault for Mac names it and goes straight to
unlock. If several qualify, choose one in the same Mac window. Check its
name and workspace address before using Touch ID or your master password.
Only the workspace you choose opens. Your current Mac view stays in place.
Back in Chrome, choose a login to fill the form. Cancelling, changing the
field, or letting the request expire keeps the field request from
unlocking Chrome.

You can also choose **Unlock with Vault for Mac** from the toolbar.
If the Mac app is missing, outdated, or unable to verify any matching
workspace, use the master password in Chrome. You can review browser access
in the Mac app’s settings. See [the pairing decision](../../docs/adr/0111-vault-browser-workspace-unlock.md)
for compatibility and verification details.

When the field window regains focus, it checks Chrome’s current session.
If the Mac connection drops before approval reaches Chrome, Chrome stays
locked. Reopen Vault for Mac and try again, or use your master password
in Chrome. Unlocking the main Mac window alone does not approve the request.

Mac Vault's Lock menus and shortcut lock all workspaces. They are available
whenever at least one workspace is unlocked, regardless of which is selected.

After unlocking on Mac, Vault can respond to Chrome and serve already cached
SSH keys while the first sync is still fetching data. Items not cached locally
become available after the sync.

Lock immediately hides Mac Vault content and stops approval of pending
integration replies. The engine finishes clearing its session as soon as its
current operation returns. Browser and clipboard requests do not block the Mac
window while waiting for the engine.

Mac Vault checks the selected workspace again when setup is incomplete or a
workspace failed to open. Use Retry to check now; completing setup does not
automatically unlock the vault.

Mac Vault asks before discarding unsaved edits when you close an editor or
switch workspaces. Lock still closes protected content immediately.

The Mac Vault settings sheet stays open while a key rotation runs. If Lock or
an error interrupts it, the owner can continue it after reopening Vault.

Confirming **Sign out** on Mac removes offline copies from that Mac and deletes
passkeys that have not synced. Synced items remain in their workspace.

## Development

From the repository root, with a migrated disposable database in `DATABASE_URL`:

```sh
npm run build -w @openbase/app-sdk
npx tsc --noEmit -p essentials/vault
npx tsx scripts/essentials/test.ts vault
npx tsx scripts/essentials/publish.ts --dry-run vault
```

The test run covers the cryptography, session and import unit tests and the
acceptance scenarios in `tests/scenarios.ts`, against the platform's record
gateway in PostgreSQL.

## Security model and limits

On Mac, time asleep counts toward the idle-lock timeout even if immediate
Lock on sleep is off. Changing the system date or time does not reset it.

- Argon2id (3 passes, 64 MiB, parallelism 1) derives the profile-encryption key.
- XChaCha20-Poly1305 encrypts private keys, item/name payloads and shared-item
  snapshots. Authenticated context binds identities, vault/item IDs, key epochs
  and item revisions (and `vault-share-v1:<keyId>` for shared links, whose fresh
  32-byte key travels only in the URL fragment and is never sent to the server).
- Curve25519-XSalsa20-Poly1305 wraps a random vault key separately for each
  recipient. Members manually verify public-key fingerprints through a trusted
  channel before sharing or accepting a shared key.
- The server applies record access plus atomic version checks. Revocation
  removes access and freezes writes until the owner rotates the key (only the owner may
  still delete an item, so one that cannot be re-encrypted never blocks the
  rotation): the next
  key is granted to exactly the remaining members, items are re-encrypted in
  resumable batches, and the switch commits once no item is left on the old
  key. Copied old secrets cannot be recalled.
- Keys live in memory, expire after five minutes without interaction (1 minute
  to 4 hours, chosen under More and kept with the sort in the person's own
  preferences record, which holds no secret; the recently opened list in the
  same record is sealed under a key derived from the person's private key),
  and are
  discarded on background/logout/user change. JavaScript string copies and OS
  clipboard contents cannot be reliably erased by the app.
- No item limit per vault (imports and rotations run in batches of 90),
  7 KiB of encoded plaintext per item,
  20 members including the owner. A 1Password export that declares more than
  256 MB unpacked is refused. Metadata (membership, public keys, IDs and
  timestamps) remains visible to the platform. No recovery/reset, autofill,
  attachments, offline vault, or plaintext assistant access. A login's passkey
  is shown and can be deleted, but the web Vault never creates or uses one.

The platform serving the client remains trusted. Automated tests are not an
independent security audit; physical-device privacy and performance checks remain outstanding. Hosted gates,
38 automated tests and desktop/phone browser walkthroughs passed on 2026-11-09.

The confirmed model and scenarios are in [domain.md](domain.md). The screens,
their states and wording are in [DESIGN.md](DESIGN.md).
