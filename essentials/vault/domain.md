# Domain

Design version 18, status: confirmed.

Client-encrypted personal and shared team vaults for logins, secure notes and other typed items such as cards, servers and Wi-Fi. Each person unlocks locally with their own master password. Shared vaults have an owner, editors and viewers, explicit invitations and recipient-specific encrypted key grants. The server stores encrypted names, item contents and private keys; membership, public keys, timestamps and identifiers remain visible metadata. No plaintext secret actions for the assistant. Implementation depends on the local OpenBase.one extension for secure native entry, foreground lifecycle signals and atomic record writes. Hosted validation and real-device verification remain release requirements.

## Rules

- **R1** Personal vaults have only their owner; shared vault records and items are visible only to the owner and explicitly granted viewers/editors. No workspace-admin decryption override in the data or actions. Whoever can publish Vault's client code (workspace admins, builder keys with publish scope) is trusted like the platform: a malicious version could read master passwords and decrypted items at the next unlock.
  - Enforced by: vaults.access, items.access, keyGrants.access, createVault, grantAccess
- **R2** Only the vault owner manages membership and key rotation; viewers cannot write or import items; editors cannot grant themselves membership-management powers. All writes go through actions.
  - Enforced by: grantAccess, revokeAccess, changeRole, startRotation, rotateItems, finishRotation, abortRotation, saveItem, importItems, deleteItem
- **R3** Writes check current revisions and key versions, including races with membership changes; rejected writes change nothing.
  - Enforced by: saveItem, importItems, deleteItem, grantAccess, changeRole, revokeAccess, startRotation, rotateItems, finishRotation, restoreItem
- **R4** Actions accept only strictly versioned encrypted envelopes, never plaintext credential fields, master passwords or unencrypted private keys. Envelope validation alone cannot prove encryption.
  - Enforced by: setupProfile, createVault, saveItem, importItems, updateItems, grantAccess, startRotation, rotateItems, finishRotation, restoreItem
- **R5** Revocation removes server access immediately and freezes item writes, imports, grants and further revocations until the owner completes a rotation. While frozen only the owner may delete an item, so an item that cannot be re-encrypted never blocks the rotation. Rotation grants the next key to exactly the remaining members, re-encrypts items in resumable batches, and finishes atomically only after every item uses the new key, then deletes old-version grants. Previously copied secrets cannot be recalled.
  - Enforced by: revokeAccess, startRotation, rotateItems, finishRotation, abortRotation, saveItem, importItems, grantAccess, deleteItem, vaults.access
- **R6** There is one profile/public key per person and one encrypted key grant per vault/recipient/key version; a member holds two only while a rotation is pending. Setup derives identity from the caller; existing public keys cannot be silently replaced.
  - Enforced by: profiles.unique, publicKeys.unique, keyGrants.unique, setupProfile
- **R7** Encrypted private-key profiles are visible only to their owner. Public keys contain no secret key material.
  - Enforced by: profiles.access, setupProfile
- **R8** Each person has one personal vault, created when they set up Vault; it never has other members. Every other vault may be shared. A vault's picture is encrypted with its name, and only its owner changes them.
  - Enforced by: createVault, grantAccess, relabelVault, vaults.unique(personalOwner)
- **R9** A deleted item stays restorable by the vault's owner and editors: restoring encrypts it again locally for its next revision, checks revisions like any write and is refused while a revocation has frozen the vault. Items deleted, and versions saved, before a key rotation stay under the retired key, whose grants the rotation deleted; they are not offered and cannot be restored. Every member of a vault reads its items' earlier encrypted versions with time and author; restoring a version saves it as a new revision. Deleted items are kept; there is no permanent deletion.
  - Enforced by: listDeletedItems, restoreItem, itemHistory, saveItem
- **R10** Each person keeps one Vault preferences record: the list sort, the idle lock time and the items they opened most recently, so all three survive a reload and follow them to other browsers. Only that person reads or changes it. The sort and lock time hold no secret and are not encrypted; the recently opened list holds only item record IDs, at most 100, sealed in the browser under a key derived from the person’s private key, so the server and admins cannot see which items they open. Only the offered lock times and an encrypted envelope for the list are accepted.
  - Enforced by: preferences.access, preferences.unique, getPreferences, savePreferences
- **R11** Vault owners and editors may share a read-only snapshot of one item through an expiring (up to 30 days), optionally one-time link (`maxOpens: 1`), refused while key rotation is required. The snapshot is built from an explicit allowlist (kind/type, title, username, password, websites, typed sections and fields, notes, and TOTP seeds only when opted in; never passkeys, password history, tags, attachments, or internal item links) and encrypted client-side with XChaCha20-Poly1305 under a fresh 32-byte random key bound to `vault-share-v1:<keyId>` that travels only in the URL fragment (`#…`), so the server never sees the key. `shares` is Vault's one `internal` collection because OpenBase.one share links (`links: true`, opening `/s/:id`) are allowed only on `internal` collections; it inherits vault access (`owner` and `editors` write/share/revoke, `viewers` read only), keeps `item` hidden from link readers (`members` only), and never returns ciphertexts from `listShares`. Revoking a share, lazily cleaning expired shares (a used-up one-time share stays listed as opened until it expires, unreadable by anyone), or removing a member (`revokeAccess`) revokes the links and deletes and purges the share record so its ciphertext is erased (`trash.purgeAfterDays: 1` backs this up). The trust model is the same as R1: whoever publishes Vault's client code serves the `/s/:id` reader page and is trusted.
  - Enforced by: shares.access, shares.item, shareItem, listShares, revokeShare, revokeAccess

## Further decisions

- **purpose**: User explicitly requested a working encrypted vault for real credentials.
- **scope**: User selected shared team vaults as well as personal vaults.
- **membership**: Proposed: explicit member invitations, owner/editor/viewer permissions. Org-chart membership alone grants no key.
- **recovery**: Proposed first version: no administrator reset capable of decrypting a personal vault; loss of master password and unlocked devices makes personal data unrecoverable. Another authorized owner may re-grant shared access after a separately designed identity-reset flow; reset is out of first-version scope.
- **security**: Local encryption and per-recipient key wrapping are required, but crypto suite, key verification protocol, lock lifecycle and secure inputs must be resolved and reviewed before use. The platform serving the client, workspace admins and builder keys with publish scope remain trusted code suppliers; a second approver or signed releases for Vault are out of first-version scope.
- **limits**: Passkeys are stored as part of logins, sealed like other secrets; they are created and used only in Vault for Mac's AutoFill and in Vault for Chrome, never in the web Vault. Attachments, offline mode and automatic org-chart provisioning are excluded; Vault for Chrome fills and copies from vaults it unlocks in the browser. No plaintext assistant access.
- **verification**: In addition to platform action scenarios: crypto known-answer/tamper tests, wrong-password behavior, recipient isolation, key-substitution detection, no-plaintext network/log/storage checks, lock/background/restart and real-device tests are required. A model design gate passing does not verify these.
- **access**: Items, key grants and shared item links inherit member rights from the vault. The schema requires nonempty base grants, so the only base principal is app; no app-identity triggers or public actions are planned. `shares` is the one `internal` collection (`links: true`, opening `/s/:id`) so visitors holding a share link can read only that single encrypted snapshot record while its decryption key stays in the URL fragment. No unconditional creator/recipient grant may survive vault revocation, and removing a member revokes and purges the shares they created in that vault.
- **implementation**: User authorized extending OpenBase.one for the full native vault. Local extension adds secureInput/foreground shell capabilities, masked native inputs, and server-only db.atomic with version checks. Cipher context uses immutable client-generated keyId identifiers because record IDs are assigned by the platform. Vaults have no item limit (target 5,000); items up to 7 KiB, including optional TOTP secrets, extra URLs, tags and labelled custom fields; up to 20 members.
- **nativeVersions**: Use OpenBase.one’s built-in record.version for concurrency and item authenticated context. Every item write atomically advances the parent vault version with an empty patch; item live events refresh clients. No duplicated revision counters are stored.
- **batches**: User requires no per-vault item limit, for 1Password migration. Atomic writes allow 100 operations and 1 MiB, so imports and rotations run in batches of at most 90 items and 800k characters. Rotation state (pending key version and pending grants) lives on the server so the owner can resume after interruption. Changes to many items at once, such as renaming or deleting a tag, use the same batches through updateItems; each batch commits atomically, so an interrupted change leaves every item either changed or untouched and running it again finishes it.
- **deletion**: Deleting an item moves it to Recently Deleted, where the vault's owner and editors restore it. The platform keeps deleted records and their history; individual items have no permanent deletion control or automatic purge outside whole-vault deletion. Restores and earlier versions work only under the vault's current key: a rotation does not re-encrypt deleted items or old versions, so the key a removed member held protects nothing that can come back. Archiving an item is a flag sealed inside its contents, so the server cannot tell an archived item from any other: it stays in its vault, readable by every member, and the clients leave it out of search, All Items, Quick Access, filling and Watchtower until an owner or editor restores it.

- **R12** An owner or editor may attach one locally sealed file to an existing entry without changing its text. A random file key, original name and media type are wrapped by the vault key in the entry revision, separately from the ciphertext in the file service. The attachment record inherits its live entry's rights; a viewer can download but not attach. The session-only file field refuses bearer links even for staged uploads. Removing access or deleting the entry blocks subsequent reads, not earlier downloaded copies. Rotating the vault key must rewrap the descriptor in the same revision as the entry.

## Scenarios

Tests name the scenario they prove, e.g. `it('[S1] …')`.

### S1 (R1) - refused

- Given Alice owns a personal vault
- When Bob or an uninvited workspace admin reads it
- Then No vault, item or key grant is disclosed
- Covers: listVaults, listItems

### S2 (R2) - refused

- Given A shared vault has an editor and a viewer
- When The editor changes membership or the viewer changes an item
- Then Every unauthorized operation is refused
- Covers: grantAccess, revokeAccess, saveItem, deleteItem

### S3 (R3) - refused

- Given A vault or item changed after a client read it
- When A client submits an old revision or key version
- Then The operation fails without partial writes
- Covers: saveItem, importItems, deleteItem, rotateItems, finishRotation

### S4 (R4) - refused

- Given An authenticated caller
- When They submit plaintext secret fields or malformed envelopes
- Then Strict input validation rejects the payload
- Covers: setupProfile, createVault, saveItem, importItems, grantAccess, startRotation, rotateItems, finishRotation

### S5 (R1)

- Given Two enrolled members and a new shared vault
- When The owner explicitly grants editor access with an encrypted key envelope, and the editor creates, lists and deletes an encrypted item
- Then Both authorized clients retrieve encrypted data; actions never return plaintext
- Covers: setupProfile, getPublicKey, createVault, grantAccess, listVaults, listItems, saveItem, deleteItem, getProfile

### S6 (R5) - refused

- Given A shared vault contains items and a member to remove
- When The owner revokes the member and anyone attempts item changes or imports before rotation
- Then Removed member loses server access; remaining members cannot write under the old key
- Covers: revokeAccess, listItems, saveItem, importItems, grantAccess, deleteItem

### S7 (R5)

- Given Revocation has frozen a vault
- When The owner grants the next key to exactly the remaining members, re-encrypts items in batches and finishes
- Then The vault switches to the new key, old grants are gone and writes are re-enabled; removed member remains excluded
- Covers: startRotation, rotateItems, finishRotation, rotationStatus, listItems, saveItem

### S8 (R5) - refused

- Given A vault requires rotation
- When The owner omits a remaining member or includes a removed member, finishes with items left on the old key, re-rotates a moved item, or a non-owner rotates
- Then Nothing commits and the vault stays frozen
- Covers: startRotation, rotateItems, finishRotation, abortRotation

### S9 (R6) - refused

- Given A member already has registered keys
- When They repeat setup with different keys or spoof another identity
- Then No identity or existing key is overwritten
- Covers: setupProfile

### S10 (R7) - refused

- Given Alice has an encrypted private-key profile
- When Bob reads that profile through the direct data API
- Then The record is inaccessible
- Covers: listItems

### S11 (R1) - refused

- Given Alice owns a personal vault
- When Alice attempts to add another member
- Then Personal vault sharing is refused
- Covers: grantAccess

### S12 (R5)

- Given A rotation was started and one batch of items re-encrypted
- When The owner opens the vault from a fresh client and continues
- Then The client receives both key grants, reads items under either key, writes and revocations stay refused, and the rotation completes
- Covers: listItems, rotationStatus, rotateItems, finishRotation, saveItem, importItems, revokeAccess

### S13 (R3)

- Given An editor of a shared vault
- When They import more than one batch of encrypted items and page through the vault
- Then Each batch commits atomically and advances the vault revision once; pages return every item exactly once; stale, oversize, duplicate or viewer imports are refused without partial inserts
- Covers: importItems, listItems

### S14 (R6) - refused

- Given A rotation is pending
- When A second grant for the same vault, recipient and key version is created
- Then The duplicate grant is refused
- Covers: startRotation

### S15 (R8) - refused

- Given Alice has a personal vault
- When Alice creates a second personal vault
- Then It is refused
- Covers: createVault

### S16 (R8) - refused

- Given Bob is a viewer of Alice's shared vault
- When Bob replaces its encrypted name and picture
- Then It is refused, and Alice can replace them
- Covers: relabelVault

### S17 (R5)

- Given Revocation has frozen a vault that holds an item
- When The owner deletes the item before rotating
- Then The item is gone and the vault stays frozen until the rotation completes
- Covers: deleteItem

### S18 (R2) - refused

- Given A shared vault has an editor and a viewer
- When An editor or viewer changes a role, or the owner changes their own role, a non-member's, one in a personal vault, with an old revision or while a revocation has frozen the vault
- Then Each change is refused and nothing changes; the owner can make the editor a viewer without a new key, after which that member's writes are refused
- Covers: changeRole, saveItem

### S19 (R5) - refused

- Given The owner revoked a member of a shared vault
- When The owner revokes another member before the rotation finishes, whether or not it has started
- Then It is refused; after finishRotation the next revocation is accepted
- Covers: revokeAccess, startRotation, finishRotation

### S20 (R9)

- Given An editor deleted an item of a shared vault after it was edited once
- When A viewer or the owner lists deleted items and restores it, and a viewer reads its versions
- Then The viewer is refused; stale, foreign or plaintext restores change nothing; the owner restores it re-encrypted for its next revision, it leaves the deleted list, and every saved version opens with its own revision, newest first with its author
- Covers: deleteItem, listDeletedItems, restoreItem, itemHistory, listItems

### S21 (R9) - refused

- Given An item was deleted before a revocation
- When The owner restores it while the vault is frozen, or after the key rotation finished
- Then Both are refused and the item is no longer offered; items deleted after the rotation are offered, and versions keep their key version
- Covers: listDeletedItems, restoreItem, itemHistory

### S22 (R10) - refused

- Given Alice saved her sort and idle lock time
- When Bob or a workspace admin reads her preferences record, or Alice saves a lock time Vault does not offer
- Then The record is inaccessible to them and the unoffered time is refused; Alice reads back what she saved, a second save updates her one record, and Bob reads his own
- Covers: getPreferences, savePreferences

### S23 (R3)

- Given An editor and a viewer of a shared vault that holds items
- When The editor re-encrypts several items in one batch, and anyone sends a stale, foreign, oversize, duplicate, plaintext or viewer batch
- Then The good batch commits atomically, advances the vault revision once and each item's revision by one; every refused batch changes nothing
- Covers: updateItems, listItems

### S24 (R10) - refused

- Given Alice saved her sort with an encrypted list of the items she opened recently
- When She sends the list as plain text, Bob or a workspace admin reads her record, or she later saves only her sort
- Then The plain-text list is refused and the record is inaccessible to them; a save without a list keeps the encrypted one, and she reads back exactly the envelope she saved
- Covers: getPreferences, savePreferences

### S26 (R11)

- Given An owner and an editor of a shared vault holding an item
- When The editor shares the item by expiring link with an encrypted snapshot, lists the vault's shares, revokes a share, and the owner removes the editor
- Then Active shares list without payloads, revoking purges the share and its ciphertext, and removing the editor revokes and purges the shares that editor created while keeping the owner's shares
- Covers: shareItem, listShares, revokeShare, revokeAccess

### S27 (R11) - refused

- Given A shared vault with an editor, a viewer and an item
- When The viewer attempts to share, list or revoke shares; an editor attempts to share during key rotation, for another vault's item, with a past or over-30-day expiry, with maxOpens other than 1 or with plaintext
- Then Every unauthorized or invalid share operation is refused without storing a share
- Covers: shareItem, listShares, revokeShare

### S28 (R11)

- Given An editor shared an item by a view-once link
- When Someone outside the workspace opens the link, reads before pressing Show, presses Show, reads the share and decrypts it with the key from the link; then a second browser opens the same link
- Then The first read waits for Show, after Show the reader gets the encrypted share without the member-only item identifier and nothing else of the vault, the key from the link decrypts it, and the second browser finds the link ended
- Covers: shareItem

### S29 (R12)

- Given An owner has a text entry in a shared vault
- When The owner uploads a sealed file and attaches it to the entry
- Then The entry's text is unchanged and the encrypted attachment is linked to the saved revision
- Covers: prepareAttachment, saveAttachment

### S30 (R12) - refused

- Given A viewer can read a shared Vault entry
- When The viewer asks to attach a file
- Then Vault refuses the write without changing the entry
- Covers: prepareAttachment

### S31 (R12) - refused

- Given A person previously had access to a shared attachment
- When The owner revokes the person's access
- Then Subsequent descriptor and file requests are refused
- Covers: getAttachment, revokeAccess


### R13: Recoverable shared-vault deletion

Only the owner can explicitly confirm deletion of a shared vault. The
Personal vault is not deletable. While Vault is removing old share links,
ordinary writes are frozen. Once committed, deletion removes online
access to the vault and its items, attachments and history for everyone.
Only the owner can recover it during the next 30 days. Recovery does not
restore other people's access or old share links. Previously downloaded
and offline copies cannot be recalled.

### S32 (R13)

- Given A shared vault has items, item trash, other members and an item link
- When The owner confirms deletion and later restores the vault
- Then Online access stops, only the owner can recover the items during the recovery window, and neither memberships nor old links return
- Covers: deleteSharedVault, listVaultRecovery, restoreSharedVault


### R14: Access keys for the command-line tool

A person may give a headless run - a server, a continuous integration job, an
agent on another machine - an access key instead of their master password. An
unlocked Vault client makes a 32-byte key, seals the key of each vault the
person names under it, bound to that access key's identifier and the vault's
current key version, and sends only the sealed keys; the access key itself is
shown once and never reaches the server. A key names at most 20 vaults and
expires within a year, and a person holds at most 20 keys. Minting is refused
for a vault the person cannot open, for a key version a rotation has replaced
and for a vault in rotation or awaiting deletion. Only its own person reads
the sealed keys back or revokes them, and revoking removes them at once. A
stolen access key stops at its next call, but what it already decrypted cannot
be recalled until that vault's key is rotated.

### S33 (R14)

- Given A person has an item in a shared vault they own
- When They mint an access key for that vault alone, read its sealed keys back and open them with the access key
- Then The sealed keys open that vault's items without the master password, another member can neither list nor read the key, and revoking it stops the next read
- Covers: createCliKey, listCliKeys, getCliKey, revokeCliKey

### S34 (R14) - refused

- Given A person can open their own vaults and a key rotation is pending in another
- When They mint an access key for a vault they cannot open, for a replaced key version, with an expiry in the past or beyond a year, or for the vault in rotation
- Then Vault refuses each one and stores no access key
- Covers: createCliKey
