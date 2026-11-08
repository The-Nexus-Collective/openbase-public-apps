# OpenSheets

Excel spreadsheets (.xlsx) in the workspace drive, edited with the
[BetterOffice](https://betteroffice.dev) spreadsheet editor (Apache-2.0). The
app keeps no data of its own: every spreadsheet is a drive file, and the
drive's sharing decides who reads and who edits. Each save is a new version of
the file.

## Variants

| Variant | What runs |
|---|---|
| Web and phone | The app in the browser and the Openbase phone app |
| Desktop | OpenSheets, the same app in its own window with its own Dock, taskbar and Start menu entry, installed with the Openbase launcher (`desktop: { name: 'OpenSheets' }`) |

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
  the person's role on the file, the edit lock or live co-editing, the Save in
  the editor's toolbar (Ctrl+S), versions, and renaming in the header. A save on
  a version someone else replaced meanwhile is refused and the person keeps
  their copy.
- `/open/:file` is where the Files view and other apps open spreadsheets with
  Sheets (`opens`), with a grant for the file.
- `/new/:folder` makes a blank spreadsheet in a drive folder (`mine`: the
  person's own files) and opens it; the Files view offers it under "New"
  (`opens.create`).

The editor runs BetterOffice's worker engine, also in a co-editing room: the
room is seeded from its replica asynchronously.

## Development

The app lives in its repository in the Openbase.one workspace (`openbase clone sheets`) and goes
live like every builder's app:

```bash
openbase dev        # locally, on preview data
openbase design     # design.json to the platform; it publishes only a confirmed design
openbase deploy     # push, build and checks
openbase test       # tests/ against the preview build
openbase publish    # the next App Store version; it stays official and preinstalled
```

After a dependency changed, `openbase notices` writes `THIRD-PARTY-NOTICES.md` and
`src/licenses.ts` again; the publish refuses stale ones.
