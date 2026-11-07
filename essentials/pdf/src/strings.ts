const en = {
  title: 'PDF',
  subtitle: 'PDFs of your workspace, with PdfCraft',
  open: 'Open a PDF from Files or from any app: it opens here, full screen. Read, annotate, arrange pages, fill in forms and sign; every save is a new version of the file.',
  desktop: 'On your computer: install OpenPDF with the Openbase launcher. It works on the same files, with your sign-in and your assistant.',
  upstream: 'Built on PdfCraft (MIT OR Apache-2.0), unchanged.',
  loading: 'Loading PdfCraft …',
  failed: 'PdfCraft could not start: {error}',
}

export type Strings = typeof en

const de: Strings = {
  title: 'PDF',
  subtitle: 'Die PDFs deines Workspaces, mit PdfCraft',
  open: 'Öffne ein PDF aus Dateien oder aus einer App: Es öffnet sich hier im Vollbild. Lesen, kommentieren, Seiten ordnen, Formulare ausfüllen und unterschreiben; jedes Speichern legt eine neue Version der Datei an.',
  desktop: 'Auf deinem Computer: Installiere OpenPDF mit dem Openbase-Launcher. Es arbeitet mit denselben Dateien, mit deiner Anmeldung und deinem Assistenten.',
  upstream: 'Beruht auf PdfCraft (MIT OR Apache-2.0), unverändert.',
  loading: 'PdfCraft wird geladen …',
  failed: 'PdfCraft konnte nicht starten: {error}',
}

const nb: Strings = {
  title: 'PDF',
  subtitle: 'PDF-ene i arbeidsområdet ditt, med PdfCraft',
  open: 'Åpne en PDF fra Filer eller fra en app: Den åpnes her i fullskjerm. Les, kommenter, ordne sider, fyll ut skjemaer og signer; hver lagring blir en ny versjon av filen.',
  desktop: 'På datamaskinen: Installer OpenPDF med Openbase-launcheren. Den bruker de samme filene, med påloggingen og assistenten din.',
  upstream: 'Bygger på PdfCraft (MIT OR Apache-2.0), uendret.',
  loading: 'Laster PdfCraft …',
  failed: 'PdfCraft kunne ikke starte: {error}',
}

const pl: Strings = {
  title: 'PDF',
  subtitle: 'Pliki PDF Twojej przestrzeni roboczej, z PdfCraft',
  open: 'Otwórz plik PDF z Plików lub z dowolnej aplikacji: otworzy się tutaj na pełnym ekranie. Czytaj, komentuj, porządkuj strony, wypełniaj formularze i podpisuj; każdy zapis to nowa wersja pliku.',
  desktop: 'Na komputerze: zainstaluj OpenPDF za pomocą launchera Openbase. Działa na tych samych plikach, z Twoim logowaniem i asystentem.',
  upstream: 'Oparte na PdfCraft (MIT OR Apache-2.0), bez zmian.',
  loading: 'Ładowanie PdfCraft …',
  failed: 'Nie udało się uruchomić PdfCraft: {error}',
}

const ALL: Record<string, Strings> = { en, de, nb, pl }

export function stringsFor(locale: string | undefined): Strings {
  return ALL[(locale ?? 'en').slice(0, 2)] ?? en
}
