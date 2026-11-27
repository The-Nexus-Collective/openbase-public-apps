# Vault crypto vectors

These files check that the Rust engine (`desktop/engine`) and the TS crypto in `src/` read and write the same bytes. The check lives in `tests/unit/vectors.test.ts`.

Nonces are random, so the two sides can't regenerate each other's output and compare bytes. Instead, each side writes vectors and the other side must open them:

| File | Written by | Opened by | Regenerated |
| --- | --- | --- | --- |
| `profile.json` | TS test (libsodium, fixed inputs) | TS `Identity.unlock`, Rust | Deterministic: regenerating gives identical bytes |
| `ts.json` | TS test, from the app's own code | TS (self-check), Rust | Fresh random keys and nonces on each run |
| `rust.json` | Rust engine (later) | TS test, when the file exists | Rust's choice |

Regenerate the TS files with `VAULT_WRITE_VECTORS=1 npx vitest run tests/unit/vectors.test.ts` inside `essentials/vault`. A plain `npx vitest run` checks that `profile.json` still reproduces, opens every entry of `ts.json`, and opens every entry of `rust.json` if it exists.

## Encoding

- Binary values (keys, salts, nonces, ciphertext) are base64url without padding.
- Passwords are JSON strings. Hash their UTF-8 bytes as they are, with no Unicode normalization.
- `envelope` and `grant` are the objects the app stores. A stored record holds `JSON.stringify(envelope)` as a string.
- `payload` is the JSON value that was sealed. The plaintext is its UTF-8 JSON text. Compare payloads after parsing, not as bytes.

## `profile.json`

```
{ "format": "vault-vectors-v1",
  "profiles": [{ personId, password, salt, privateKey, publicKey, masterKey, profile: LockedProfile }] }
```

`masterKey` is Argon2id v1.3 (t=3, m=64 MiB, p=1, 32 bytes) of the password with `salt`. `profile.encryptedPrivateKey` is XChaCha20-Poly1305 of `privateKey` under `masterKey`, with associated data `JSON.stringify([profile.format, personId, publicKey])`. Rust must re-derive `masterKey`, open the profile, and get back `privateKey`, whose X25519 public key is `publicKey`.

## `ts.json` / `rust.json`

```
{ "format": "vault-vectors-v1",
  "generator": "ts" | "rust",
  "maxItemText": 7168,     // largest sealable item plaintext, UTF-8 bytes
  "maxItemBytes": 32768,   // largest plaintext the opener accepts
  "identities":   [{ personId, password, publicKey, profile: LockedProfile }],
  "grants":       [{ name, vaultKey, context: GrantContext, senderPublicKey, recipientPublicKey, grant: KeyGrant }],
  "items":        [{ name, vaultKey, context: ItemContext, envelope, payload, contents }],
  "oversized":    [{ name, bytes, payload }],
  "names":        [{ name, vaultKey, keyId, keyVersion, context: ItemContext, envelope, payload, label }],
  "derivedIds":   [{ vaultKey, vaultId, keyVersion, label, id }],
  "fingerprints": [{ publicKey, fingerprint }],
  "rotations":    [{ name, fromKey, toKey, from: ItemContext, to: ItemContext, before, after, payload }] }
```

- **identities**: unlock `profile` with `password`. The result has public key `publicKey`.
- **grants**: the recipient is the identity whose `personId` is `context.recipientId`. It opens `grant` from `senderPublicKey`, which yields the 32-byte `vaultKey`.
- **items**: open `envelope` with `vaultKey` and `context`. The result parses to `payload`. `contents` is what the app's item reader (`readContents`) makes of the payload, or `null` when the app refuses the item. TS behaviour that Rust should mirror:
  - `login-before-extended-format`: a payload with missing optional fields gets their empty defaults. In `favorite-non-boolean`, a `favorite` that isn't `true` becomes `false`.
  - `unknown-extra-field`: unknown fields are kept in `contents`, so an edit carries them forward.
  - `unknown-type-label`: `type` is a free label, so an unknown label opens normally.
  - `unknown-kind`: a `kind` other than `login` or `note` is refused (`contents: null`). TS shows nothing for it. Rust may open such items read-only, but must not rewrite them.
  - `invalid-field-shape`: refused (`contents: null`).
  - `max-size`: the plaintext is exactly `maxItemText` bytes and must seal.
  - `login-with-passkey`, `passkey-unknown-field`: a login's `passkey` object (`v`, `rpId`, `credentialId`, `userHandle`, `userName`, `userDisplayName`, `algorithm`, `privateKey`, `created`) is read as it is, unknown keys inside it included. The key material is fake.
  - `passkey-on-note`, `passkey-malformed`: a `passkey` on anything but a login, or one with a missing or wrong-typed field, an empty or non-base64url id, handle or key, a `v` below 1 or a negative `created`, is refused (`contents: null`).
  - `max-size-with-passkey`: a login with a passkey of exactly `maxItemText` bytes must seal.
  - `type-*`: one entry per known type label.
- **oversized**: `payload` serializes to `bytes` (`maxItemText + 1`) UTF-8 bytes. Sealing it must fail.
- **names**: vault names are sealed with `context = { vaultId: keyId, itemId: "name", keyVersion, revision: 1 }`. `label` is the decoded `{ name, avatar }`. A legacy plain-string name gets the avatar the app derives from `keyId`. `label: null` means the app refuses the name.
- **derivedIds**: `id` is the import id that the vault key derives for `label` (keyed BLAKE2b).
- **fingerprints**: the fingerprint is the unkeyed BLAKE2b-256 hex digest of the public key.
- **rotations**: an item re-encrypted by a key rotation. `before` opens with `fromKey` and `from`; `after` opens with `toKey` and `to`, which is `from` with the next key version and the next revision. Both parse to `payload`. TS writes `after` the way the web rotation does (it seals what `readContents` read); Rust writes it the way Vault for Mac does (it re-seals the decrypted plaintext as it is).

Associated data for items and names is `JSON.stringify(["vault-item-v1", vaultId, itemId, keyVersion, revision])`. For grants it is `JSON.stringify(["vault-grant-v1", vaultId, keyVersion, recipientId, senderPublicKey, recipientPublicKey])`, and it is appended to the 32-byte key inside the `crypto_box` plaintext.

## `strength.json`

```
{ "format": "vault-strength-v2", "minLength": 10, "cases": [{ password, score, label }] }
```

The password strength table both clients must agree on. TS checks `passwordStrength` against it in `tests/unit/strength-vectors.test.ts`; Rust checks `strength::score` in `engine/src/watchtower_tests.rs`.

- Under `minLength` characters (code points) a password is `Too short` (score 0).
- Otherwise the score comes from an estimate in bits. The password is first cut to its shortest repeating unit. Each run of 3 or more characters that repeat or step by one code point (`aaa`, `abc`, `321`) costs `log2(pool) + log2(run length)`. Each common word from the shared list (compared case-insensitively, with `0 1 ! 3 4 @ 5 $ 7` read as `o i i e a a s s t`) costs 10. The longer match wins, and a run wins a tie. Every other character adds `log2(pool)`, but no more than twice the number of distinct characters count. `pool` adds 26, 26, 10 and 33 for lowercase, uppercase, digits and anything else.
- Under 60 bits is `Weak` (1), under 100 `Fair` (2), otherwise `Strong` (3).
- Vault for Mac's Watchtower calls a login password weak when its score is below 2. The web's master password meter keeps its own 14-character minimum (`masterStrength`).

## `fields.json`

```
{ "format": "vault-field-vectors-v1",
  "cases": [{ kind, value, display, stored, warning, brand }] }
```

How a typed field (`cardNumber`, `cvv`, `pin`, `expiry`, `iban`, `date`, `email`, `phone`, `menu`, none) shows, stores and warns. Written by hand; `tests/unit/field-kinds.test.ts` and the engine's `field_kinds_tests.rs` both check every case. `display` is what the item shows (card numbers grouped by brand, IBANs in upper case in groups of four, `MM/YYYY` as `MM/YY`; a `date` stays `YYYY-MM-DD` here and each client shows it in the reader's language), `stored` is what a save writes (card numbers and IBANs without spaces, a readable expiry as `MM/YYYY`), `warning` is the warning code or `null` (a warning never blocks a save), and `brand` is the card brand from the number, only for `cardNumber`.

## `watchtower.json`

```
{ "format": "vault-watchtower-v1", "today": "YYYY-MM-DD", "soonDays": 30,
  "items": [{ name, contents, issues, link, expires, ignored }],
  "duplicates": [{ name, items, groups, ignored }] }
```

The Watchtower alerts both clients must agree on, written by hand. `tests/unit/watchtower.test.ts` checks `watchtower` in `src/watchtower.ts`; Rust checks `Watchtower::assess` and `view` in `engine/src/alerts_tests.rs`. Each item is checked alone on `today`:

- `issues` are the alerts it raises, sorted: `weak`, `unsecured`, `passkeyAvailable`, `weakBesidePasskey`, `twoFactorAvailable`, `expired`, `expiring`. Breached and reused passwords and passkeys removed members could use need other items or the network and are tested elsewhere.
- A website is listed when its host, or a parent of it with at least two labels, is in `src/watchtower-sites.json`. `link` is the 2FA Directory setup page for `twoFactorAvailable`, raised for a login with a password and no one-time password (`totp` or an `otp` field).
- `expires` is the earliest expiry: a field whose id (stored, or inferred from the type's English label) is `expiry`, `expires` or `expiry_date`, or any `date` or `expiry` field with `"expiryAlert": true`. A `date` expires on its day, a month and year at the end of the month. Before today is `expired`; up to `soonDays` days ahead is `expiring`.
- `ignored` lists the alerts the item's `ignoredAlerts` hides; they are reported apart and not in `issues`.
- `duplicates`: logins with the same first website host (without `www.`) and the same username, compared case-insensitively. `groups` lists item indexes per group; an item that ignores `duplicates` is reported in `ignored` and still counts in its group's size.

## `webauthn.json`

```
{ "format": "vault-webauthn-v1", "aaguid", "createFlags", "signFlags",
  "cases": [{ name, rpId, scalar, privateKey, credentialId, userHandle, clientDataHash,
              publicKey, registrationData, attestationObject, assertionData, signature }] }
```

How a passkey is made and used, so Vault for Chrome (`browser/src/webauthn.ts`) and the engine (`engine/src/webauthn.rs`) agree byte for byte. Written by the engine's `webauthn_vectors` test from fixed keys (`VAULT_WRITE_VECTORS=1` regenerates it; a plain run checks the file still reproduces); `browser/tests/webauthn.test.ts` checks every case.

- `scalar` is the P-256 private key; `privateKey` is its PKCS#8 DER as stored in a login's `passkey.privateKey` (with the public key inside), and both sides must read the other's.
- `publicKey` is the COSE key, `registrationData` the authenticator data of a new passkey (flags `createFlags`, AAGUID, credential id, COSE key), `attestationObject` its `none` attestation in CBOR.
- `assertionData` is the sign-in authenticator data (flags `signFlags`, counter 0) and `signature` the DER ECDSA signature of `assertionData ‖ clientDataHash`. Both sides sign with RFC 6979 and do not normalize `s`, so the signatures are equal.
