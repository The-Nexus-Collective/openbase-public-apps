# OpenDocs

Word documents (.docx) in the workspace drive, edited with the
[BetterOffice](https://betteroffice.dev) word processor (Apache-2.0). The app
keeps no data of its own: every document is a drive file, and the drive's
sharing decides who reads and who edits. Each save is a new version of the file.

## Variants

| Variant | What runs |
|---|---|
| Web and phone | The app in the browser and the OpenBase.one phone app |
| Desktop | OpenDocs, the same app in its own window with its own Dock, taskbar and Start menu entry, installed with the OpenBase.one launcher (`desktop: { name: 'OpenDocs' }`) |

## Origin and licenses

OpenDocs is built on BetterOffice by The OpenOOXML Project
([openooxml/betteroffice](https://github.com/openooxml/betteroffice), Apache-2.0); the manifest
names the release as `upstream`. The app uses its own name and none of BetterOffice's marks.
`THIRD-PARTY-NOTICES.md` and `src/licenses.ts` (`openbase notices`) list every
open-source component it ships with the full license text; the app shows them on `/licenses`,
and the App Store page names the origin.

## Data

No collections. Documents are drive files; the app lists them with
`ctx.drive.list`, stores new ones with `files.addFile` and opens and saves them
through document grants (`ctx.files.grant({ file })`, `openDocument`,
`saveDocument`), so every right is the drive's own and a save on an outdated
version is refused. Word files a record of another app holds open the same way
and save back into that record.

## Actions

| Action | Effect | What it does |
|---|---|---|
| `listDocuments` | read | The .docx files the person may read, newest first; `query` filters by name |
| `createDocument` | write | A new document from `title` and Markdown `content`, in the person's files or `folder` |
| `readDocument` | read | Paragraphs with number, text, style and heading level; `from`/`limit` page; `original` reads without pending tracked changes |
| `replaceInDocument` | write | Replaces exact text (first or `all`) as a tracked change unless `tracked: false`; `version` refuses stale changes |
| `insertIntoDocument` | write | Inserts Markdown paragraphs `after` a paragraph number (0 = start, none = end), tracked by default |
| `renameDocument` | write | Renames the drive file |

`readDocument`, `replaceInDocument` and `insertIntoDocument` take either a drive
file id (`file`) or a document a record holds (`document`).

## Screens

- `/` lists the documents, creates a new one and opens one from the drive.
- `/edit/:file` edits a drive file full screen in the shell's document session:
  the person's role on the file, the edit lock or live co-editing, versions and
  renaming in the header. The editor stores a version once the person or the
  assistant paused for three seconds, and on its Save (Ctrl+S). A save on
  a version someone else replaced meanwhile is refused and the person keeps
  their copy.
- `/open/:file` is where the Files view and other apps open Word files with
  Docs (`opens`), with a grant for the file.
- `/new/:folder` makes a blank document in a drive folder (`mine`: the
  person's own files) and opens it; the Files view offers it under "New"
  (`opens.create`).

The editor, its fonts and its WebAssembly run in the canvas (`src/canvas`); the
backend uses the headless `@betteroffice/docx` engine.

## Development

The app lives in its repository in the OpenBase.one workspace (`openbase clone docs`) and goes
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
