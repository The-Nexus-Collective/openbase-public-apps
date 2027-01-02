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
2. `sendDocument` runs `documents.send`. Every signer gets a mail when it is
   their turn, with their personal link `/s/<token>`: it opens the document
   without signing in, for colleagues as for people outside. Members are also
   notified and see it under "To sign". Someone who signs alone gets no mail to
   sign; the mail that the document went out opens their signing page. Other
   status mails lead the creator to the document, which needs a sign-in.
3. Signers fill their fields and sign (`sign` through a link, `signAsMember`
   for members in the app). With "ask for a code", people outside confirm a
   code mailed to them first (`sendCode`). The certificate says for each signer
   whether they signed by link, by link and code, or signed in.
4. After the last signature the app writes the values into the PDF, appends a
   completion certificate with the audit trail, signs the file and runs
   `documents.complete`. Everyone gets the signed PDF.

The platform runs a trigger at most once, so a last step that fails or is cut
off is not repeated by it. The app does that itself: before each try it sets
the `finish` timer for the next one (after 3, 10 and 30 minutes), and the
hourly `finishOverdue` picks up every document still out although everyone
signed. The trail says why a try failed (`finish_failed`; the certificate
leaves it out), and the owner can try at once (`finishDocument`).

A decline by any signer runs `documents.decline` and ends the document; the
owner can withdraw (`cancelDocument`), and the `expire` timer ends documents
whose signing period ran out. The `remind` timer reminds the signers whose
turn it is every few days.

## Templates and value fields

A template is a `documents` record with `kind: 'template'`: a PDF, signers
that stand for roles (`role`), a signing order and fields per role. Its owner
uses it, colleagues it is shared with (`viewers`) and, when `public`, every
member (`mayUse`).

A template may carry value fields (`type: 'value'`). Each names a `key`, a
dotted path in the style of contract fields (`employee.firstName`,
`employment.startDate`; `VALUE_KEY` in `shared/types.ts`), and is required or
optional. A document started from the template (`createFromTemplate`,
`sendFromTemplate`) gets the text given for each key as fixed text: the value
field becomes a `label` that keeps its `key`, and `sendDocument` writes it into
the PDF. A required key without a text, or a key the template does not have,
is refused, and no draft is left behind. An optional key without a text leaves
its field out. Value fields exist only on templates; `saveAsTemplate` turns
keyed text back into value fields. The prepare canvas places them under "Fixed
text and values" with their key.

## Word templates

A template may also be a Word file (`.docx`, uploaded for `documents.source`;
ADR 0015, decision 6). Wherever a value belongs, its text says
`{{employee.lastName}}`. Each placeholder is a required value key, next to the
value fields placed on the PDF, and `listTemplates` names it like one. The OS
turns the Word file into the template's PDF (`ctx.files.convert`, ADR 0057).
Until the job ends, the record holds a blank page and `converting` holds a
mark of that conversion; the trigger `wordConverted` (`on: { files: true }`)
then takes the PDF in. The mark is written before the job starts and travels
in the job's `data`, because the trigger may run before `convert` has
answered: the job's id is not known in time to be that mark. Signature fields
are placed on that PDF as on any other.

A document from a Word template is the Word file with every placeholder
replaced by its value (`shared/word.ts`). Word often splits typed text into
several runs, so a placeholder is found in the text of the whole paragraph
and written into the run where it starts, with that run's formatting. The
filled file is turned into the document's PDF, and the template's fields keep
their places. A request (`sendFromTemplate`, `signature-request@1` `request`)
from a Word template answers at once as a draft and goes out when its PDF is
made. A draft is not sent before that. If the conversion fails, the owner is
told and nothing is sent.

A Word template may say one thing for a woman, one for a man and one for
everyone else: `{{gender: Mitarbeiterin | Mitarbeiter | Mitarbeitende}}`. The
value `employee.gender` picks the form (`female`, `male`, anything else);
without a third form, everyone else reads the first two joined by a slash
(`Mitarbeiterin/Mitarbeiter`). The template lists `employee.gender` as a value
key that is never required: without it the form for everyone else is used, so
an app that may not read the gender sends none and the document tells nothing
about the person. "Use template" offers it as a choice. The create dialog's
help text explains the syntax in every language.

## Contract: `signature-request@1`

OpenSignature defines and holds `signature-request@1` (`contract.ts`, ADR 0015)
on `documents`, so other apps send documents to sign without building signing
themselves. Every call runs as the person behind it, never as an app: the
document belongs to that person, and the templates are the ones they may use.

| Action | Server action | What it does |
| --- | --- | --- |
| `templates` | `listTemplates` | The templates the person may use, with their roles in order and value keys (`required`) |
| `request` | `sendFromTemplate` | Starts and sends a document from a template in one step: `values` by key, one signer per `role` (a member or a name and address), optional `title`, `message`, `expiresAt`, `reference` and `level`. Refuses `advanced` and `qualified`, a template the person may not use and a missing required value. Answers the request's ref |
| `cancel` | `cancelRequest` | Withdraws a request out for signing, as its owner |
| `preview` | `previewFromTemplate` | The document a template becomes with `values`, before anything is sent: a PDF template with the values written in, a Word template filled and turned into a PDF by the OS (`status` `converting` until then; ask again with `preview`). Missing values stay empty. Answers `file`, the PDF as a `document` for the caller. The preview is kept in `previews`, read only by who asked, and deleted an hour later (`dropPreview` timer) |

The record carries `title`, `message`, `owner`, `order`, `reference` (the
caller's own id, for `where` and to match events), how far signing got
(`signerCount`, `signedCount`, `waitingFor`: the roles whose turn it is) and
its dates, and once completed `signed`: the sealed PDF as a `document`, a
grant for the reading person that they open with `ctx.files.openDocument`
(ADR 0015, decision 5). States: `sent`, then `completed`, `declined`,
`cancelled` or `expired`; each final state raises the event of the same name.
A caller files the signed PDF with a trigger `as: 'creator'`, which runs as
the person who sent the request even when OpenSignature completed it as
itself. Drafts and templates are records of the collection without a contract
state.

Not yet in the contract: requests with a finished PDF the caller made.

## Mail

Every mail goes through the OpenBase.one mail service (`ctx.mailboxes`), to
people outside and to members alike. It leaves from the workspace's default
`noreply` address, or from a shared mailbox once an admin adds OpenSignature to
one under Manage; the settings page shows which mailboxes it may send from and
checks them again (`checkMail`). Where the workspace has no mail, members are
still notified in the app, and guests' links can be copied by hand
(`signingLink`).

## Personal links

A link is `<signer id>_<HMAC>` over the signer's nonce. For people outside the
key is the document's `linkKey`, which only the owner and the app read;
`renewLink` rolls the nonce, so the old link stops working. A member's link has
a key of its own (`signers.linkKey`), made with their first mail and read only
by the app: the owner gets no such link and cannot build one, so nobody can
sign as a colleague from inside the app. Whoever holds a link can sign with it,
as with any signing link sent by mail. Visitors reach the app only through the
`signing`, `markViewed`, `sendCode`, `sign` and `decline` actions with that
token.

Mails sent before members had such links carry `/sign/<signer id>`, the page in
the app. Opened without a sign-in it offers to mail the link (`mailLink`): only
to the member's own address, at most once in five minutes, and the answer never
carries the link.

Once the document is completed, the page opens the signed PDF and the
certificate through addresses that work for 15 minutes (`ctx.files.link`), so
files too large for the mail reach signers as well.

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
| `fields` | Fields on the pages, per signer, with their values; value fields of templates with their `key` |
| `activities` | The audit trail, a journal |
| `keys` | The workspace's signing key and certificate |
| `settings` | Signing page address, reminder and expiry defaults, mailbox check |

## Tests

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/essentials_test npx tsx scripts/essentials/test.ts signature
```
