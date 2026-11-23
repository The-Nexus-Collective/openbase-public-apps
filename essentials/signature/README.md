# OpenSignature

Document signing for the workspace. People upload a PDF (or pick one from
their files), choose who signs - colleagues or people outside the workspace -
place fields for each signer on the pages and send it. Signers sign in order
or all at once. When everyone has signed, the app seals the PDF with a digital
signature and a completion certificate. OpenSignature is an official
OpenBase.one app that workspaces install from the App Store.

## Upstream

OpenSignature reimplements the features of
[OpenSign](https://github.com/OpenSignLabs/OpenSign) (v3.1.1, AGPL-3.0-only)
natively on the app SDK: self-signing, signing in order or in parallel, the
guest signing page, decline, forward, reminders, templates, the audit trail,
the completion certificate and PKCS#7 PDF signatures. No code is copied from
OpenSign; the manifest names it as `upstream`, so the app's notices credit it.

## Flow

1. A member creates a draft (`createDocument`, `createFromTemplate`), adds
   signers (`setSigners`) and places fields on the pages in the prepare canvas
   (`saveFields`).
2. `sendDocument` runs `documents.send`. Members see the document under "To
   sign"; people outside get a mail with their personal link `/s/<token>`.
3. Signers fill their fields and sign (`sign` for guests, `signAsMember` for
   members). With "ask for a code", guests confirm a code mailed to them first
   (`sendCode`).
4. After the last signature the app writes the values into the PDF, appends a
   completion certificate with the audit trail, signs the file and runs
   `documents.complete`. Everyone gets the signed PDF.

A decline by any signer runs `documents.decline` and ends the document; the
owner can withdraw (`cancelDocument`), and the `expire` timer ends documents
whose signing period ran out. The `remind` timer reminds the signers whose
turn it is every few days.

## Mail

Every mail goes through the OpenBase.one mail service (`ctx.mailboxes`), from a
shared mailbox the app is a member of. An admin adds OpenSignature to a shared
mailbox under Manage; the settings page shows which mailboxes it may send from
and checks them again (`checkMail`). Without a mailbox, members are still
notified in the app, and guests' links can be copied by hand (`signingLink`).

## Guest links

A link is `<signer id>.<HMAC>` over the signer's nonce with the document's
`linkKey`, which only the owner and the app read. `renewLink` rolls the nonce,
so the old link stops working. Visitors reach the app only through the
`signing`, `markViewed`, `sendCode`, `sign` and `decline` actions with that
token.

## Signatures

The app creates an RSA-2048 key and a self-issued certificate for the
workspace on first use (`keys`, private part readable only by the app). The
signed PDF carries an `adbe.pkcs7.detached` signature over the whole file with
a byte range; `verifyPdf` checks a PDF and reports whether it was signed by
this workspace and whether it was changed after signing. PDF readers show the
signature as valid but the signer as unknown, since the certificate is not
issued by a public authority.

The certificate, the CMS structure and its check use
[PKI.js](https://github.com/PeculiarVentures/PKI.js) on WebCrypto
(`server/pkcs7.ts`); `server/pdfsign.ts` only reserves the signature's place
in the PDF and fills in the byte range.

Text values are written in Noto Sans (Latin, Greek and Cyrillic, subset
without hinting), typed signatures in Dancing Script, or Noto Sans when a name
has characters Dancing Script lacks. Only what the PDF uses is embedded. The
fonts sit base64-encoded in `server/fonts/` under the SIL Open Font License
(`shared/font-license.ts`); Dancing Script is unmodified, as its reserved font
name requires. Characters outside these scripts (Chinese, Arabic, …) become
`?`.

## Data

| Collection | What |
| --- | --- |
| `documents` | Documents and templates (`kind`), lifecycle draft → sent → completed / declined / cancelled / expired |
| `signers` | One per signer, in order; unique per address and per member |
| `fields` | Fields on the pages, per signer, with their values |
| `activities` | The audit trail, a journal |
| `keys` | The workspace's signing key and certificate |
| `settings` | Signing page address, reminder and expiry defaults, mailbox check |

## Tests

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/essentials_test npx tsx scripts/essentials/test.ts signature
```
