# OpenSlides

PowerPoint presentations (.pptx) in the workspace drive, edited with the
[BetterOffice](https://betteroffice.dev) slide editor (Apache-2.0). The app
keeps no data of its own: every presentation is a drive file, and the drive's
sharing decides who reads and who edits. Each save is a new version of the file.

## Variants

| Variant | What runs |
|---|---|
| Web and phone | The app in the browser and the OpenBase.one phone app |
| Desktop | OpenSlides, the same app in its own window with its own Dock, taskbar and Start menu entry, installed with the OpenBase.one launcher (`desktop: { name: 'OpenSlides' }`) |

## Origin and licenses

OpenSlides is built on BetterOffice by The OpenOOXML Project
([openooxml/betteroffice](https://github.com/openooxml/betteroffice), Apache-2.0); the manifest
names the release as `upstream`. The app uses its own name and none of BetterOffice's marks.
`THIRD-PARTY-NOTICES.md` and `src/licenses.ts` (`openbase notices`) list every
open-source component it ships with the full license text; the app shows them on `/licenses`,
and the App Store page names the origin.

## Data

No collections. Presentations are drive files; the app lists them with
`ctx.drive.list`, stores new ones with `files.addFile` and opens and saves them
through document grants (`ctx.files.grant({ file })`, `openDocument`,
`saveDocument`), so every right is the drive's own and a save on an outdated
version is refused. Presentations a record of another app holds open the same
way and save back into that record.

## Actions

| Action | Effect | What it does |
|---|---|---|
| `listPresentations` | read | The .pptx files the person may read, newest first; `query` filters by name |
| `createPresentation` | write | A 16:9 deck: title slide from `title`/`subtitle`, then one slide per `# heading` of the `outline` (`-` points, `>` notes) |
| `readPresentation` | read | Every slide's number, title, shape texts and speaker notes, plus the deck as Markdown |
| `replaceInPresentation` | write | Replaces exact text (first or `all`, on every slide or one `slide`), keeping its formatting; `version` refuses stale changes |
| `setSpeakerNotes` | write | Sets the notes of one slide |
| `renamePresentation` | write | Renames the drive file |

`readPresentation`, `replaceInPresentation` and `setSpeakerNotes` take either a
drive file id (`file`) or a document a record holds (`document`).

## Screens

- `/` lists the presentations, creates a new one and opens one from the drive.
- `/edit/:file` edits a drive file full screen in the shell's document session:
  the person's role on the file, the edit lock or live co-editing, versions and
  renaming in the header. The editor stores a version once the person or the
  assistant paused for three seconds, and on its Save (Ctrl+S). A save on
  a version someone else replaced meanwhile is refused and the person keeps
  their copy.
- `/open/:file` is where the Files view and other apps open presentations with
  Slides (`opens`), with a grant for the file.
- `/new/:folder` makes a blank presentation in a drive folder (`mine`: the
  person's own files) and opens it; the Files view offers it under "New"
  (`opens.create`).

The editor lays text out with BetterOffice's bundled fonts, each also registered
under the Office font it matches (Calibri, Cambria, Arial, Times New Roman,
Courier New).

## Development

The app lives in its repository in the OpenBase.one workspace (`openbase clone slides`) and goes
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
