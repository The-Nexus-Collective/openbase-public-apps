## PowerPoint presentations where they live

OpenSlides opens every .pptx in your drive in a full slide editor, right in the browser. Nothing is converted or imported: the file stays a PowerPoint presentation, and colleagues who use Microsoft PowerPoint keep working with the same file.

## What OpenSlides does

- **A real slide editor:** layouts, text, shapes, images, tables and backgrounds, with slide thumbnails to add and remove slides.
- **Speaker notes and presenting:** write notes for every slide and present full screen straight from the browser.
- **Versions:** every save becomes a new version of the file in the drive, and earlier versions stay available.
- **Working together:** several people edit the same presentation at the same time.
- **Drive sharing:** the drive decides who reads and who edits; OpenSlides adds no permissions of its own.
- **The assistant:** reads decks, drafts new ones from an outline, updates text and writes speaker notes.
- **New and open:** create presentations in any drive folder, or open a .pptx from the drive or your computer.

## Open source

OpenSlides is built on **[BetterOffice](https://betteroffice.dev)**, an open-source office suite for the web by The OpenOOXML Project. The slide editor, the PowerPoint file engine, its translations and the bundled fonts come from BetterOffice and are used unmodified under the Apache License 2.0. BetterOffice is an independent project; naming it does not mean it endorses OpenSlides.

| Component | Used for | License | Copyright |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/pptx`, `pptx-react`, `pptx-i18n`, `fonts` | Slide editor, PowerPoint file engine, translations, font loader | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 font families: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 and more | Fonts that lay out like the Office fonts | SIL Open Font License 1.1 | The respective font projects |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | User interface | MIT | Meta Platforms, Inc. and affiliates |
| 12 more packages, e.g. Remote DOM, Preact Signals, htm | The app runtime | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Their authors |

All 37 components, each with its full license text, are listed in the app under **Open-source licenses** (linked at the bottom of the start page) and in `THIRD-PARTY-NOTICES.md` in the app's source.
