# OpenPDF

OpenPDF is OpenBase.one's edition of PdfCraft ([storytold/pdfcraft](https://github.com/storytold/pdfcraft),
by the PdfCraft authors, MIT OR Apache-2.0) for the PDFs of a workspace. It opens a PDF from Files
or any app that holds one (`opens: pdf` on `/open/:file`), full screen; every save is a new
version of the file, with the rights the person has in the app that holds it. OpenPDF is an
official OpenBase.one app that workspaces install from the App Store; it keeps no records of its own.

## Variants

| Variant | Where | What runs |
|---|---|---|
| Web and phone | `src/`, `canvas.html` | OpenPDF's browser build in the app's canvas (`src/canvas/`) |
| Desktop | `desktop/` | OpenPDF, PdfCraft's desktop app with the OpenBase.one shell ([desktop/README.md](desktop/README.md)) |

Both are built by OpenBase.one from the release `upstream` in `openbase.app.ts` names, through the
same synced sources (`desktop/sync.sh`): `desktop/web.sh` for the browser, which
writes `public/upstream/` (part of the repository: the builder doesn't compile Rust), and
`desktop/build.sh` on OpenBase.one's desktop build machines. The canvas loads the module and the
wasm the build's `index.html` names from `upstream/`.

## Origin, name and licenses

OpenPDF carries its own name and icons and no ArtCraft mark (PdfCraft's NOTICE keeps those out of
its license): `desktop/sync.sh` renames the interface strings in every language, takes out the
ArtCraft logos, community card and Discord button, and points Help at OpenBase.one. The About dialog,
the app's licenses page (`/licenses`) and the App Store page name the origin: PdfCraft, its
authors, its repository and its license.

| Where | What ships |
|---|---|
| Browser build (`upstream/`) | `LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE` (with OpenBase.one's changes on top), font and icon licenses, `THIRD-PARTY-LICENSES.txt` (every Rust crate inside, from the desktop SDK's `third-party.py`) |
| AppImage, `.app` in the `.dmg`, `.msi` | The same files (`usr/share/doc/openbase-pdf/`, `Contents/Resources/`, the install folder) |
| The app's own code | `THIRD-PARTY-NOTICES.md` and `src/licenses.ts` (`openbase notices`), shown on `/licenses` |

## The canvas

PdfCraft runs in page-host mode (its `HOSTING.md`): the canvas hands it the document
(`pdfcraft:open`), and PdfCraft's Save comes back as `pdfcraft:save`, which the canvas stores
through `document.save` as a new version (`pdfcraft:saved`); unsaved changes report through
`document.changed`. `src/canvas/pdfcraft.ts` holds that protocol.

## For the assistant

While a PDF is open beside the assistant, the canvas offers it steps on that file
(`document.assist`, `src/canvas/agent/`), and the state names the file, its pages and whether
the editor holds unsaved work: `pdf_overview`, `pdf_read_text`, `pdf_find_text` (matches with
an id and where they stand on the page), `pdf_preview` (a page as a picture, drawn by pdf.js),
`pdf_replace_text`, `pdf_add_text`, `pdf_fill_form`, `pdf_rotate_pages`, `pdf_remove_pages`
and `pdf_move_pages`. Those take the place of the actions for the same changes
(`rotatePages`, `removePages`, `movePages`, `fillForm`). Replacing text rewrites the page's
content where the text stands: the old glyphs leave their operation, which keeps its advance so
the rest of the line stays put, and the new text goes in the same font where the file holds its
glyphs (a subset font only those it already shows), otherwise in the closest standard font at
the same place, size and colour. The invisible text of scanned pages is refused. Each change is
a new version (`document.replace`), on which PdfCraft starts again, so no tab of the old version
is left to save over it; while PdfCraft has unsaved changes, changes wait until the person saved.

The assistant works on the same PDFs without a window, through the actions in `server/`
(`pdf-lib`, no native code): `listPdfs`, `readPdf` (pages, title, form fields, and for drive
files a window of the drive's text), `createPdf` (A4 from text: `#`/`##` headings, `---` for
a new page), `rotatePages`, `removePages`, `movePages`, `fillForm`, `extractPages` and
`mergePdfs`. A PDF is named by its drive id (`file`) or by a `document` grant for one another
app holds. Changes are new versions of the file with the person's rights on it; with
`version` a change on an outdated version is refused (409). Extracting and merging make new
files and leave the originals alone. Encrypted PDFs are refused with that reason.

## Tests

| Test | Proves |
|---|---|
| `[S1]` | The manifest opens PDFs on `/open/:file` from the release it names and is a program on the computer |
| `[S2]` | The canvas loads the module and the wasm the browser build's page names, from `upstream/` only |
| `[S3]` | A PDF written from text lists and reads back |
| `[S4]` | A PDF nobody shared stays invisible and unchanged for a colleague |
| `[S5]` | Turning, removing and reordering pages are versions; an outdated version is refused |
| `[S6]` | Changes that would break the PDF are refused |
| `[S7]` | Forms fill by field names; unknown fields and options are refused |
| `[S8]` | Extracting and merging make new PDFs and leave the originals |
| `[S9]` | In the open PDF the assistant reads the pages, the text and where it stands |
| `[S10]` | It changes an amount in a standard font, right-aligned in its column, as a new version |
| `[S11]` | It changes text in an embedded subset font with the font's own glyphs; the rest of the line stays in place |
| `[S12]` | Letters a subset font lacks are written in the closest standard font, in place, size and colour |
| `[S13]` | It deletes text, changes several pieces at once and words placed one by one |
| `[S14]` | A match of another version, a change while the editor has unsaved work and a failed store are refused; a PDF the person may only read offers reading only |
| `[S15]` | It adds text, turns and reorders pages, in place of the server actions for the open file |
| `[S16]` | The invisible text of a scanned page is left alone |


## Development

The app lives in its repository in the OpenBase.one workspace (`openbase clone pdf`) and goes
live like every builder's app:

```bash
openbase dev        # locally, on preview data
openbase design     # design.json to the platform; it publishes only a confirmed design
openbase deploy     # push, build and checks
openbase test       # tests/ against the preview build
openbase publish    # the next App Store version; it stays official
```

After a dependency changed, `openbase notices` writes `THIRD-PARTY-NOTICES.md` and
`src/licenses.ts` again; the publish refuses stale ones.

A new PdfCraft release or a change under `desktop/` needs the browser build again:
`OPENBASE_DESKTOP_SDK=<OpenBase.one's desktop SDK> desktop/web.sh` (see [desktop/README.md](desktop/README.md)),
then commit `public/upstream/` with it.
