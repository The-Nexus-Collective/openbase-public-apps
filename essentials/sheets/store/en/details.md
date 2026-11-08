## Excel spreadsheets where they live

OpenSheets opens every .xlsx in your drive in a full spreadsheet editor, right in the browser. Nothing is converted or imported: the file stays an Excel workbook, and colleagues who use Microsoft Excel keep working with the same file.

## What OpenSheets does

- **A real spreadsheet:** formulas that recalculate as you type, number and currency formats, fills, borders, merged cells and several sheets per workbook.
- **Charts:** charts in the workbook are shown and kept as they are.
- **Versions:** every save becomes a new version of the file in the drive, and earlier versions stay available.
- **Working together:** several people edit the same workbook at the same time.
- **Drive sharing:** the drive decides who reads and who edits; OpenSheets adds no permissions of its own.
- **The assistant:** reads sheets as tables, builds new spreadsheets and fills in values and formulas.
- **New and open:** create spreadsheets in any drive folder, or open a .xlsx from the drive or your computer.

## Open source

OpenSheets is built on **[BetterOffice](https://betteroffice.dev)**, an open-source office suite for the web by The OpenOOXML Project. The spreadsheet editor, the Excel file and calculation engine and its translations come from BetterOffice and are used unmodified under the Apache License 2.0. BetterOffice is an independent project; naming it does not mean it endorses OpenSheets.

| Component | Used for | License | Copyright |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/xlsx`, `xlsx-react`, `xlsx-i18n` | Spreadsheet editor, Excel file and calculation engine, translations | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | User interface | MIT | Meta Platforms, Inc. and affiliates |
| 12 more packages, e.g. Remote DOM, Preact Signals, htm | The app runtime | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Their authors |

All 18 components, each with its full license text, are listed in the app under **Open-source licenses** (linked at the bottom of the start page) and in `THIRD-PARTY-NOTICES.md` in the app's source.
