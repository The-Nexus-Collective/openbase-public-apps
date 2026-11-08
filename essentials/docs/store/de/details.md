## Word-Dokumente dort, wo sie liegen

OpenDocs öffnet jede .docx aus deinem Drive in einer vollwertigen Textverarbeitung, direkt im Browser. Nichts wird umgewandelt oder importiert: Die Datei bleibt ein Word-Dokument, und wer mit Microsoft Word arbeitet, arbeitet mit derselben Datei weiter.

## Was OpenDocs kann

- **Echte Textverarbeitung:** Formatvorlagen, Schriften, Überschriften, Listen, Tabellen, Bilder, Kopf- und Fußzeilen, Seitenlayout.
- **Änderungen nachverfolgen und kommentieren:** Änderungen prüfen wie in Word und einzeln oder alle auf einmal annehmen oder ablehnen.
- **Versionen:** Jedes Speichern wird eine neue Version der Datei im Drive, frühere Versionen bleiben erhalten.
- **Gemeinsam arbeiten:** Mehrere Personen bearbeiten dasselbe Dokument gleichzeitig.
- **Freigaben im Drive:** Der Drive bestimmt, wer liest und wer bearbeitet; OpenDocs bringt keine eigenen Berechtigungen mit.
- **Der Assistent:** liest Dokumente, entwirft neue aus deinen Notizen und schlägt Änderungen als nachverfolgte Änderungen vor, die du annimmst oder ablehnst.
- **Neu und öffnen:** Lege Dokumente in jedem Drive-Ordner an oder öffne eine .docx aus dem Drive oder von deinem Computer.

## Open Source

OpenDocs basiert auf **[BetterOffice](https://betteroffice.dev)**, einer Open-Source-Office-Suite für das Web von The OpenOOXML Project. Der Editor, die Word-Datei-Engine, ihre Übersetzungen und die mitgelieferten Schriften stammen aus BetterOffice und werden unverändert unter der Apache License 2.0 verwendet. BetterOffice ist ein eigenständiges Projekt; die Nennung bedeutet nicht, dass es OpenDocs empfiehlt.

| Komponente | Wofür | Lizenz | Copyright |
| --- | --- | --- | --- |
| [BetterOffice](https://github.com/openooxml/betteroffice): `@betteroffice/docx`, `docx-react`, `docx-i18n`, `fonts` | Editor, Word-Datei-Engine, Übersetzungen, Schriftenlader | Apache-2.0 | © 2026 Elia Hilse, The OpenOOXML Project |
| 18 Schriftfamilien: Liberation, Carlito, Caladea, Inter, Roboto, Open Sans, Source Sans 3 und weitere | Schriften mit den Maßen der Office-Schriften | SIL Open Font License 1.1 | Die jeweiligen Schriftprojekte |
| Symbole von [Lucide](https://github.com/lucide-icons/lucide) und [Feather](https://github.com/feathericons/feather) | Symbole in der Prüfleiste | ISC, MIT | Lucide Icons and Contributors; Cole Bemis |
| [React](https://github.com/facebook/react) (react, react-dom, scheduler) | Oberfläche | MIT | Meta Platforms, Inc. and affiliates |
| [Radix UI](https://github.com/radix-ui/primitives) (25 Pakete) | Menüs und Auswahllisten | MIT | WorkOS |
| 27 weitere Pakete, z. B. Floating UI, Sonner, Remote DOM | Positionierung, Hinweise, die App-Laufzeit | MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD | Ihre Autorinnen und Autoren |

Alle 79 Komponenten mit ihrem vollständigen Lizenztext findest du in der App unter **Open-Source-Lizenzen** (verlinkt unten auf der Startseite) und in `THIRD-PARTY-NOTICES.md` im Quellcode der App.
