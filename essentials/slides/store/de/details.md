## PowerPoint-Präsentationen dort, wo sie liegen

OpenSlides öffnet jede .pptx aus deinem Drive in einem vollwertigen Folieneditor, direkt im Browser. Nichts wird umgewandelt oder importiert: Die Datei bleibt eine PowerPoint-Präsentation, und wer mit Microsoft PowerPoint arbeitet, arbeitet mit derselben Datei weiter.

## Was OpenSlides kann

- **Echter Folieneditor:** Layouts, Text, Formen, Bilder, Tabellen und Hintergründe, mit Folienübersicht zum Hinzufügen und Löschen.
- **Sprechernotizen und Präsentieren:** Notizen zu jeder Folie schreiben und im Vollbild direkt aus dem Browser präsentieren.
- **Versionen:** Jedes Speichern wird eine neue Version der Datei im Drive, frühere Versionen bleiben erhalten.
- **Gemeinsam arbeiten:** Mehrere Personen bearbeiten dieselbe Präsentation gleichzeitig.
- **Freigaben im Drive:** Der Drive bestimmt, wer liest und wer bearbeitet; OpenSlides bringt keine eigenen Berechtigungen mit.
- **Der Assistent:** liest Präsentationen, entwirft neue aus einer Gliederung, aktualisiert Texte und schreibt Sprechernotizen.
- **Neu und öffnen:** Lege Präsentationen in jedem Drive-Ordner an oder öffne eine .pptx aus dem Drive oder von deinem Computer.

## Open Source

OpenSlides basiert auf **[BetterOffice](https://betteroffice.dev)**, einer Open-Source-Office-Suite für das Web von The OpenOOXML Project. Der Folieneditor, die PowerPoint-Datei-Engine, ihre Übersetzungen und die mitgelieferten Schriften stammen aus BetterOffice und werden unverändert unter der Apache License 2.0 verwendet. BetterOffice ist ein eigenständiges Projekt; die Nennung bedeutet nicht, dass es OpenSlides empfiehlt.

| Komponente | Wofür | Lizenz | Copyright |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/pptx`, `pptx-react`, `pptx-i18n`, `fonts` | Folieneditor, PowerPoint-Datei-Engine, Übersetzungen, Schriftenlader | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 Schriftfamilien: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 und weitere | Schriften mit den Maßen der Office-Schriften | SIL Open Font License 1.1 | Die jeweiligen Schriftprojekte |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Oberfläche | MIT | Meta Platforms, Inc. and affiliates |
| 12 weitere Pakete, z. B. Remote DOM, Preact Signals, htm | Die App-Laufzeit | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause | Ihre Autorinnen und Autoren |

Alle 37 Komponenten mit ihrem vollständigen Lizenztext findest du in der App unter **Open-Source-Lizenzen** (verlinkt unten auf der Startseite) und in `THIRD-PARTY-NOTICES.md` im Quellcode der App.
