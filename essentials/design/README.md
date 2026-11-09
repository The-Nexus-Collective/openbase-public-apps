# OpenDesign

OpenDesign is Openbase's edition of DesignCraft ([storytold/designcraft](https://github.com/storytold/designcraft),
by the DesignCraft authors, MIT OR Apache-2.0), a page layout app with master pages, linked text frames, paragraph styles and PDF export, for the files of a workspace. It opens
the design files and its project files (.designcraft, .indd, .indt) from Files or any app that holds one (`opens` on `/open/:file`), full screen, and
starts new ones from its home page or from "New" in Files (`/new/:folder`). OpenDesign is an official
Openbase.one app that workspaces install from the App Store; it keeps no records of its own.

## Variants

| Variant | Where | What runs |
|---|---|---|
| Web and phone | `src/`, `canvas.html` | OpenDesign's browser build in the app's canvas (`src/canvas/`) |
| Desktop | the Openbase launcher | The same app in the launcher's window (`desktop: { name }`), with the drive's files |

The browser build is made by Openbase from the release `upstream` in `openbase.app.ts` names:
`desktop/sync.sh` checks the release out and makes it OpenDesign, `desktop/web.sh` builds it for the
browser into `public/upstream/`. CI builds it on publishing (`essentials-web`), so the builder
compiles no Rust. The canvas loads the module and the wasm the build's `index.html` names from `upstream/`.

## Origin, name and licenses

OpenDesign carries its own name and icon and no ArtCraft mark (DesignCraft's NOTICE keeps those out of
its license): `desktop/sync.sh` renames the interface strings (file format markers stay as they are)
and puts OpenDesign's mark (`desktop/brand/`) where ArtCraft's logos were. The app's licenses page
(`/licenses`) and the App Store page name the origin: DesignCraft, its authors, its repository and its license.

| Where | What ships |
|---|---|
| Browser build (`upstream/`) | `LICENSE-MIT`, `LICENSE-APACHE`, `NOTICE` (with Openbase's changes on top), font and icon licenses, `THIRD-PARTY-LICENSES.txt` (every Rust crate inside) |
| The app's own code | `THIRD-PARTY-NOTICES.md` and `src/licenses.ts` (`openbase notices`), shown on `/licenses` |

## The canvas

DesignCraft runs in the page-host mode of craft-web-host ([storytold/craft-libs](https://github.com/storytold/craft-libs)),
which `desktop/craft-host` (in this repository) wires into the release: the canvas hands it the document
(`designcraft:open`), and its saves come back as `designcraft:save`. A save of the open file's type is a new
version through `document.save` (`designcraft:saved`); anything else (a project, an export, a new file) the canvas
hands the page, which stores it in the drive where the person picks, or for a new file in the folder it was
started in, and opens it there. Unsaved changes report through `document.changed`. `src/canvas/craft.ts`
holds that protocol, `src/save.ts` the saving.

## For the assistant

`listFiles` lists the files OpenDesign opens with their folder, who created them and when they changed;
`renameFile` renames one and keeps its extension. Both work with the person's rights in the drive.

## Tests

| Test | Proves |
|---|---|
| `[S1]` | The manifest opens the files on `/open/:file`, new ones on `/new/:folder`, from the release it names, in the launcher |
| `[S2]` | The canvas loads the module and the wasm the browser build's page names, from `upstream/` only |
| `[S3]` | A save of the open type is a version, everything else a file of its own |
| `[S4]` | The list shows the files OpenDesign opens and no others |
| `[S5]` | A rename keeps the type |
| `[S6]` | A file nobody shared stays invisible and unchanged for a colleague; other files are left alone |

## Development

```bash
openbase dev        # locally, on preview data
openbase deploy     # push, build and checks
openbase test       # tests/ against the preview build
openbase publish    # the next App Store version; it stays official
```
