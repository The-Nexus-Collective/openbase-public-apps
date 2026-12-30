# OpenSheets

Excel spreadsheets (.xlsx) in the workspace drive, edited with the
[BetterOffice](https://betteroffice.dev) spreadsheet editor (Apache-2.0). The
app keeps no data of its own: every spreadsheet is a drive file, and the
drive's sharing decides who reads and who edits. Each save is a new version of
the file.

## Variants

| Variant | What runs |
|---|---|
| Web and phone | The app in the browser and the OpenBase.one phone app |
| Desktop | OpenSheets, the same app in its own window with its own Dock, taskbar and Start menu entry, installed with the OpenBase.one launcher (`desktop: { name: 'OpenSheets' }`) |

## Origin and licenses

OpenSheets is built on BetterOffice by The OpenOOXML Project
([openooxml/betteroffice](https://github.com/openooxml/betteroffice), Apache-2.0); the manifest
names the release as `upstream`. The app uses its own name and none of BetterOffice's marks.
`THIRD-PARTY-NOTICES.md` and `src/licenses.ts` (`openbase notices`) list every
open-source component it ships with the full license text; the app shows them on `/licenses`,
and the App Store page names the origin.

## Data

No collections. Spreadsheets are drive files; the app lists them with
`ctx.drive.list`, stores new ones with `files.addFile` and opens and saves them
through document grants (`ctx.files.grant({ file })`, `openDocument`,
`saveDocument`), so every right is the drive's own and a save on an outdated
version is refused. Spreadsheets a record of another app holds open the same
way and save back into that record.

## Actions

| Action | Effect | What it does |
|---|---|---|
| `listSpreadsheets` | read | The .xlsx files the person may read, newest first; `query` filters by name |
| `createSpreadsheet` | write | A new spreadsheet from `title` and `rows` (tab-separated or CSV), first row bold unless `header: false` |
| `readSpreadsheet` | read | Markdown tables of the workbook, a `sheet` or a `range`; for a range every cell's text and formula |
| `setCells` | write | Writes `rows` from cell `at` on, as typed (= starts a formula), recalculated; `version` refuses stale changes |
| `renameSpreadsheet` | write | Renames the drive file |

`readSpreadsheet` and `setCells` take either a drive file id (`file`) or a
document a record holds (`document`).

## Screens

- `/` lists the spreadsheets, creates a new one and opens one from the drive.
- `/edit/:file` edits a drive file full screen in the shell's document session:
  the person's role on the file, the edit lock or live co-editing, versions and
  renaming in the header. The editor stores a version once the person or the
  assistant paused for three seconds, and on its Save (Ctrl+S). A save on
  a version someone else replaced meanwhile is refused and the person keeps
  their copy.
- `/open/:file` is where the Files view and other apps open spreadsheets with
  Sheets (`opens`), with a grant for the file.
- `/new/:folder` makes a blank spreadsheet in a drive folder (`mine`: the
  person's own files) and opens it; the Files view offers it under "New"
  (`opens.create`).

The editor runs BetterOffice's worker engine, always collaborative: the room
is seeded from its replica asynchronously.

BetterOffice reads `navigator.clipboard` on Ctrl/Cmd+V, which the browser
refuses in a canvas. `src/canvas/paste.ts` hands it the content of the
browser's `paste` event instead; Paste in the cell menu names the shortcut.

## Functions while a formula is typed

BetterOffice offers no function autocomplete: the names live in the engine's
WebAssembly, and a plugin sees a cell only once it is written. So the app
carries its own list (`src/canvas/functions.ts`) and offers it beside the cell
editor and the formula bar (`src/canvas/suggestions.tsx`): the functions a
half-typed name could become, and the arguments of the call being filled in.
Arrow keys choose, Tab or Enter inserts the function with its bracket open,
Escape closes the list before it abandons the edit. Nothing is offered outside
a formula or inside a text.

The keys and the field are taken in the capture phase, the way `paste.ts`
takes Ctrl/Cmd+V, because the editor's plugin API has no hook into a cell
while it is being typed. Argument names stay in the formula's own language,
as the function names do (`openooxml/betteroffice#3565`).
`tests/functions.test.ts` computes every name in the engine, so the list never
offers a function a cell would answer with `#NAME?`.

## A reference taken from the sheet

BetterOffice commits the cell on any press in the grid and has no mode for
pointing at a reference, so a formula could not take one from the sheet: the
press ended the edit and `=SUM(` was stored as text. `src/canvas/point.tsx`
takes the press in the capture phase before the grid sees it, asks the
editor's own hit test which cell is under the pointer (`getPositionAtPoint`,
reachable only through a plugin) and writes the reference into the field. A
drag writes a rectangle, the next drag rewrites it as Excel does, and a comma
starts the next argument.

A formula is committed as the person meant it: whichever way the entry ends,
the brackets still open are closed (`src/canvas/closing.ts`). BetterOffice
stores `=SUM(A1:A3` as text, and the cell then shows an error for a formula
that only lacked its last bracket; Excel closes them, so nobody types the last
one. Enter and Tab are not the only ways an entry ends, so a press elsewhere
and the loss of the focus close them too. Escape still drops the entry, and a
cell opened but not written in is left as it was.

It holds back wherever the gesture means something else: a press on the field
itself moves the caret, a finger drags the sheet to scroll it, and a press
anywhere but inside a formula at a place a value may begin is left to the
editor.

## Donna in the editor

In an open spreadsheet the assistant works with BetterOffice's own agent tools
(`xlsx_read_range`, `xlsx_write_range`, `xlsx_format`, `xlsx_sort`, …), which the
editor offers through `document.assist`. Donna edits as a second collaborator
on the editor's replica: her changes appear live, reach everyone in the room,
are saved with the file and are selected in the editor. `xlsx_preview` shows
her a picture of a range she changed.

BetterOffice refuses structural changes in a collaborative workbook (rows and
columns, sheets, charts, conditional formats, defined names, filters). Those
tools run on a standalone copy of what the editor holds and are stored with
`document.replace` as a new version, which opens again for everyone editing.

Undo and Redo (toolbar and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y) take back the
latest change, the person's or Donna's (`src/canvas/agent/history.ts`). Donna's
go back through her copy's history, which leaves what the person changed
meanwhile. A change stored as a new version is taken back through the file's
versions.

The tool layer is BetterOffice's `packages/agents` at the `upstream` release,
vendored into `src/canvas/agent/betteroffice/` by `fork/sync.sh`. The script
checks out the tag from the manifest, copies the files and applies this
fork's edits (font size and color in `xlsx_format`, no node APIs, the browser's
xlsx engine alone in `engines.ts`). Each edit
must match, so a new release that moved the code fails loudly. To take over a
new BetterOffice release, raise `upstream.tag` and run
`OPENBASE_DESKTOP_SDK=<openbase>/desktop fork/sync.sh`.

## Development

The app lives in its repository in the OpenBase.one workspace (`openbase clone sheets`) and goes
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
