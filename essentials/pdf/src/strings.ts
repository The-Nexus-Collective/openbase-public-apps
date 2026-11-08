const en = {
  title: 'OpenPDF',
  subtitle: 'PDFs of your workspace',
  open: 'Open a PDF from Files or from any app: it opens here, full screen. Read, annotate, arrange pages, fill in forms and sign; every save is a new version of the file.',
  desktop: 'On your computer: install OpenPDF with the Openbase launcher. It works on the same files, with your sign-in and your assistant.',
  upstream: "OpenPDF is Openbase's edition of PdfCraft by the PdfCraft authors (github.com/storytold/pdfcraft), MIT OR Apache-2.0.",
  loading: 'Loading OpenPDF …',
  failed: 'OpenPDF could not start: {error}',
  licenses: 'Open-source licenses',
  licensesSubtitle: 'The open-source software inside OpenPDF',
  builtOn: 'Based on PdfCraft',
  builtOnText: 'OpenPDF is Openbase\'s edition of PdfCraft, an open-source PDF workbench by the PdfCraft authors, under the MIT License or the Apache License 2.0. Openbase gave it its name and icons and connected it to the drive; the changes are listed in NOTICE.',
  crates: 'The Rust components inside the editor are listed with their licenses in THIRD-PARTY-LICENSES.txt, beside NOTICE in the app and in every desktop package.',
  components: 'Components and licenses',
  componentsHint: 'Every open-source component the app itself ships, with its license and the full license text.',
}

export type Strings = typeof en

const de: Strings = {
  title: 'OpenPDF',
  subtitle: 'Die PDFs deines Workspaces',
  open: 'Öffne ein PDF aus Dateien oder aus einer App: Es öffnet sich hier im Vollbild. Lesen, kommentieren, Seiten ordnen, Formulare ausfüllen und unterschreiben; jedes Speichern legt eine neue Version der Datei an.',
  desktop: 'Auf deinem Computer: Installiere OpenPDF mit dem Openbase-Launcher. Es arbeitet mit denselben Dateien, mit deiner Anmeldung und deinem Assistenten.',
  upstream: 'OpenPDF ist Openbases Ausgabe von PdfCraft der PdfCraft-Autoren (github.com/storytold/pdfcraft), MIT OR Apache-2.0.',
  loading: 'OpenPDF wird geladen …',
  failed: 'OpenPDF konnte nicht starten: {error}',
  licenses: 'Open-Source-Lizenzen',
  licensesSubtitle: 'Die Open-Source-Software in OpenPDF',
  builtOn: 'Basiert auf PdfCraft',
  builtOnText: 'OpenPDF ist Openbases Ausgabe von PdfCraft, einer Open-Source-PDF-Werkbank der PdfCraft-Autoren, unter der MIT-Lizenz oder der Apache-Lizenz 2.0. Openbase hat Namen und Symbole geändert und sie mit dem Drive verbunden; die Änderungen stehen in NOTICE.',
  crates: 'Die Rust-Komponenten im Editor stehen mit ihren Lizenzen in THIRD-PARTY-LICENSES.txt, neben NOTICE in der App und in jedem Desktop-Paket.',
  components: 'Komponenten und Lizenzen',
  componentsHint: 'Jede Open-Source-Komponente, die die App selbst mitbringt, mit ihrer Lizenz und dem vollständigen Lizenztext.',
}

const nb: Strings = {
  title: 'OpenPDF',
  subtitle: 'PDF-ene i arbeidsområdet ditt',
  open: 'Åpne en PDF fra Filer eller fra en app: Den åpnes her i fullskjerm. Les, kommenter, ordne sider, fyll ut skjemaer og signer; hver lagring blir en ny versjon av filen.',
  desktop: 'På datamaskinen: Installer OpenPDF med Openbase-launcheren. Den bruker de samme filene, med påloggingen og assistenten din.',
  upstream: 'OpenPDF er Openbases utgave av PdfCraft av PdfCraft-forfatterne (github.com/storytold/pdfcraft), MIT OR Apache-2.0.',
  loading: 'Laster OpenPDF …',
  failed: 'OpenPDF kunne ikke starte: {error}',
  licenses: 'Lisenser for åpen kildekode',
  licensesSubtitle: 'Programvaren med åpen kildekode i OpenPDF',
  builtOn: 'Bygger på PdfCraft',
  builtOnText: 'OpenPDF er Openbases utgave av PdfCraft, en PDF-arbeidsbenk med åpen kildekode fra PdfCraft-forfatterne, under MIT-lisensen eller Apache-lisensen 2.0. Openbase ga den navn og ikoner og koblet den til disken; endringene står i NOTICE.',
  crates: 'Rust-komponentene i redigeringsprogrammet står med lisensene sine i THIRD-PARTY-LICENSES.txt, ved siden av NOTICE i appen og i hver skrivebordspakke.',
  components: 'Komponenter og lisenser',
  componentsHint: 'Hver komponent med åpen kildekode som appen selv har med, med lisensen og hele lisensteksten.',
}

const pl: Strings = {
  title: 'OpenPDF',
  subtitle: 'Pliki PDF Twojej przestrzeni roboczej',
  open: 'Otwórz plik PDF z Plików lub z dowolnej aplikacji: otworzy się tutaj na pełnym ekranie. Czytaj, komentuj, porządkuj strony, wypełniaj formularze i podpisuj; każdy zapis to nowa wersja pliku.',
  desktop: 'Na komputerze: zainstaluj OpenPDF za pomocą launchera Openbase. Działa na tych samych plikach, z Twoim logowaniem i asystentem.',
  upstream: 'OpenPDF to wydanie PdfCraft autorów PdfCraft przygotowane przez Openbase (github.com/storytold/pdfcraft), MIT OR Apache-2.0.',
  loading: 'Ładowanie OpenPDF …',
  failed: 'Nie udało się uruchomić OpenPDF: {error}',
  licenses: 'Licencje open source',
  licensesSubtitle: 'Oprogramowanie open source w OpenPDF',
  builtOn: 'Oparte na PdfCraft',
  builtOnText: 'OpenPDF to wydanie PdfCraft przygotowane przez Openbase; PdfCraft to warsztat PDF open source autorów PdfCraft, na licencji MIT lub Apache 2.0. Openbase nadał mu nazwę i ikony oraz połączył go z dyskiem; zmiany są opisane w NOTICE.',
  crates: 'Komponenty Rust w edytorze są wymienione z licencjami w THIRD-PARTY-LICENSES.txt, obok NOTICE w aplikacji i w każdym pakiecie na komputer.',
  components: 'Komponenty i licencje',
  componentsHint: 'Każdy komponent open source, który aplikacja sama zawiera, z licencją i pełnym tekstem licencji.',
}

const ALL: Record<string, Strings> = { en, de, nb, pl }

export function stringsFor(locale: string | undefined): Strings {
  return ALL[(locale ?? 'en').slice(0, 2)] ?? en
}

/** A page title for `mountApp` in the other languages (`titles`). */
export function titles(key: keyof Strings): Record<string, string> {
  return { de: String(de[key]), pl: String(pl[key]), nb: String(nb[key]) }
}
