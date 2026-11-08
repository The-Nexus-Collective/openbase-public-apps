## Word documents where they live

OpenDocs opens every .docx in your drive in a full word processor, right in the browser. Nothing is converted or imported: the file stays a Word document, and colleagues who use Microsoft Word keep working with the same file.

## What OpenDocs does

- **A real word processor:** styles, fonts, headings, lists, tables, images, headers and footers, page layout.
- **Tracked changes and comments:** review edits like in Word, accept or reject them one by one or all at once.
- **Versions:** every save becomes a new version of the file in the drive, and earlier versions stay available.
- **Working together:** several people edit the same document at the same time.
- **Drive sharing:** the drive decides who reads and who edits; OpenDocs adds no permissions of its own.
- **The assistant:** reads documents, drafts new ones from your notes and suggests changes as tracked changes you accept or reject.
- **New and open:** create documents in any drive folder, or open a .docx from the drive or your computer.

## Open source

OpenDocs is built on **[BetterOffice](https://betteroffice.dev)**, an open-source office suite for the web by The OpenOOXML Project. The editor, the Word file engine, its translations and the bundled fonts come from BetterOffice and are used unmodified under the Apache License 2.0. BetterOffice is an independent project; naming it does not mean it endorses OpenDocs.

| Component | Used for | License | Copyright |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/docx`, `docx-react`, `docx-i18n`, `fonts` | Editor, Word file engine, translations, font loader | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 font families: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 and more | Fonts that lay out like the Office fonts | SIL Open Font License 1.1 | The respective font projects |
| [Lucide](https://github.com/lucide-icons/lucide) and [Feather](https://github.com/feathericons/feather) icons | Icons in the review sidebar | ISC, MIT | Lucide Icons and Contributors; Cole Bemis |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | User interface | MIT | Meta Platforms, Inc. and affiliates |
| [Radix UI](https://github.com/radix-ui/primitives) (25 packages) | Menus and selection lists | MIT | WorkOS |
| 27 more packages, e.g. Floating UI, Sonner, Remote DOM | Positioning, notifications, the app runtime | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD | Their authors |

All 79 components, each with its full license text, are listed in the app under **Open-source licenses** (linked at the bottom of the start page) and in `THIRD-PARTY-NOTICES.md` in the app's source.
