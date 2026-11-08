## Excel-Tabellen dort, wo sie liegen

OpenSheets öffnet jede .xlsx aus deinem Drive in einer vollwertigen Tabellenkalkulation, direkt im Browser. Nichts wird umgewandelt oder importiert: Die Datei bleibt eine Excel-Arbeitsmappe, und wer mit Microsoft Excel arbeitet, arbeitet mit derselben Datei weiter.

## Was OpenSheets kann

- **Echte Tabellenkalkulation:** Formeln, die beim Tippen neu rechnen, Zahlen- und Währungsformate, Füllfarben, Rahmen, verbundene Zellen und mehrere Blätter pro Arbeitsmappe.
- **Diagramme:** Diagramme in der Arbeitsmappe werden angezeigt und bleiben erhalten.
- **Versionen:** Jedes Speichern wird eine neue Version der Datei im Drive, frühere Versionen bleiben erhalten.
- **Gemeinsam arbeiten:** Mehrere Personen bearbeiten dieselbe Arbeitsmappe gleichzeitig.
- **Freigaben im Drive:** Der Drive bestimmt, wer liest und wer bearbeitet; OpenSheets bringt keine eigenen Berechtigungen mit.
- **Der Assistent:** liest Blätter als Tabellen, legt neue Tabellen an und trägt Werte und Formeln ein.
- **Neu und öffnen:** Lege Tabellen in jedem Drive-Ordner an oder öffne eine .xlsx aus dem Drive oder von deinem Computer.

## Open Source

OpenSheets basiert auf **[BetterOffice](https://betteroffice.dev)**, einer Open-Source-Office-Suite für das Web von The OpenOOXML Project. Der Tabelleneditor, die Excel-Datei- und Rechen-Engine und ihre Übersetzungen stammen aus BetterOffice und werden unverändert unter der Apache License 2.0 verwendet. BetterOffice ist ein eigenständiges Projekt; die Nennung bedeutet nicht, dass es OpenSheets empfiehlt.

| Komponente | Wofür | Lizenz | Copyright |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/xlsx`, `xlsx-react`, `xlsx-i18n` | Tabelleneditor, Excel-Datei- und Rechen-Engine, Übersetzungen | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Oberfläche | MIT | Meta Platforms, Inc. and affiliates |
| 12 weitere Pakete, z. B. Remote DOM, Preact Signals, htm | Die App-Laufzeit | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Ihre Autorinnen und Autoren |

Alle 18 Komponenten mit ihrem vollständigen Lizenztext findest du in der App unter **Open-Source-Lizenzen** (verlinkt unten auf der Startseite) und in `THIRD-PARTY-NOTICES.md` im Quellcode der App.
