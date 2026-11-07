# PDF

PdfCraft ([storytold/pdfcraft](https://github.com/storytold/pdfcraft), MIT OR Apache-2.0) for
the PDFs of a workspace. PDF opens a PDF from Files or any app that holds one (`opens: pdf` on
`/open/:file`) in PdfCraft, full screen; every save is a new version of the file, with the
rights the person has in the app that holds it. PDF is an official Openbase.one app that every
workspace starts with; it keeps no records of its own.

## Variants

| Variant | Where | What runs |
|---|---|---|
| Web and phone | `src/`, `canvas.html` | PdfCraft's browser build in the app's canvas (`src/canvas/`) |
| Desktop | `desktop/` | OpenPDF, PdfCraft's desktop app with the Openbase shell ([desktop/README.md](desktop/README.md)) |

Both come from the release `upstream` in `openbase.app.ts` names. The builder puts the web
build (`upstream.web`, checked against its SHA-256) into the frontend as `upstream/`; the canvas
loads the module and the wasm PdfCraft's `index.html` names from there, which the canvas's
`connect-src` allows. Openbase's desktop build machines build OpenPDF from the same tag
(`desktop/build.sh`).

## The canvas

PdfCraft runs in page-host mode (its `HOSTING.md`): the canvas hands it the document
(`pdfcraft:open`), and PdfCraft's Save comes back as `pdfcraft:save`, which the canvas stores
through `document.save` as a new version (`pdfcraft:saved`); unsaved changes report through
`document.changed`. `src/canvas/pdfcraft.ts` holds that protocol.

## For the assistant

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
| `[S2]` | The canvas loads the module and the wasm PdfCraft's page names, from `upstream/` only |
| `[S3]` | A PDF written from text lists and reads back |
| `[S4]` | A PDF nobody shared stays invisible and unchanged for a colleague |
| `[S5]` | Turning, removing and reordering pages are versions; an outdated version is refused |
| `[S6]` | Changes that would break the PDF are refused |
| `[S7]` | Forms fill by field names; unknown fields and options are refused |
| `[S8]` | Extracting and merging make new PDFs and leave the originals |

Run them with `npx tsx scripts/essentials/test.ts pdf` (needs `DATABASE_URL`).
