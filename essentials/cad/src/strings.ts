export type Strings = {
  title: string
  subtitle: string
  document: string
  make: string
  makeHint: string
  none: string
  noneHint: string
  start: string
  open: string
  openHint: string
  openTitle: string
  recent: string
  search: string
  noMatches: string
  name: string
  place: string
  myFiles: string
  createdBy: string
  updated: string
  rename: string
  renamed: string
  cancel: string
  saveAsTitle: string
  saved: string
  notSaved: string
  error: string
  desktop: string
  licensesFooter: string
  loading: string
  failed: string
  licenses: string
  licensesSubtitle: string
  builtOn: string
  builtOnText: string
  crates: string
  components: string
  componentsHint: string
}

const STRINGS: Record<'en' | 'de' | 'nb' | 'pl', Strings> = {
  en: {
    title: "OpenCAD",
    subtitle: "DWG and DXF drawings",
    document: "Drawing",
    make: "New drawing",
    makeHint: "An empty drawing in OpenCAD",
    none: "No drawings yet",
    noneHint: "Open a DWG or DXF file from your drive or start a new drawing.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenCAD",
    recent: "Recent drawings",
    search: "Search",
    noMatches: "Nothing matches the search",
    name: "Name",
    place: "Place",
    myFiles: "My files",
    createdBy: "Created by",
    updated: "Changed",
    rename: "Rename",
    renamed: "Renamed",
    cancel: "Cancel",
    saveAsTitle: "Save from OpenCAD",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenCAD with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenCAD is built on CADCraft and other open-source software.",
    loading: "OpenCAD is starting…",
    failed: "OpenCAD could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenCAD is built on",
    builtOn: "Built on CADCraft",
    builtOnText: "OpenCAD is OpenBase.one’s edition of CADCraft, a 2D CAD app for DWG and DXF drawings with layers, blocks, dimensions and snapping, by the CADCraft authors. OpenBase.one builds it from the CADCraft release v0.18.0 with OpenCAD’s name and icon and connects it to the drive; the code stays CADCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates CADCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenCAD",
    subtitle: "DWG- und DXF-Zeichnungen",
    document: "Zeichnung",
    make: "Neue Zeichnung",
    makeHint: "Eine leere Zeichnung in OpenCAD",
    none: "Noch keine Zeichnungen",
    noneHint: "Öffne eine DWG- oder DXF-Datei aus deinem Drive oder beginne eine neue Zeichnung.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenCAD öffnen",
    recent: "Zuletzt bearbeitet",
    search: "Suchen",
    noMatches: "Nichts passt zur Suche",
    name: "Name",
    place: "Ort",
    myFiles: "Meine Dateien",
    createdBy: "Erstellt von",
    updated: "Geändert",
    rename: "Umbenennen",
    renamed: "Umbenannt",
    cancel: "Abbrechen",
    saveAsTitle: "Aus OpenCAD speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenCAD mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenCAD basiert auf CADCraft und weiterer Open-Source-Software.",
    loading: "OpenCAD startet…",
    failed: "OpenCAD konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenCAD aufbaut",
    builtOn: "Basiert auf CADCraft",
    builtOnText: "OpenCAD ist die OpenBase.one-Ausgabe von CADCraft der CADCraft-Autoren. OpenBase.one baut es aus dem CADCraft-Release v0.18.0 mit dem Namen und Icon von OpenCAD und verbindet es mit dem Drive; der Code bleibt der von CADCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die CADCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenCAD",
    subtitle: "DWG- og DXF-tegninger",
    document: "Tegning",
    make: "Ny tegning",
    makeHint: "En tom tegning i OpenCAD",
    none: "Ingen tegninger ennå",
    noneHint: "Åpne en DWG- eller DXF-fil fra disken eller start en ny tegning.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenCAD",
    recent: "Nylig redigert",
    search: "Søk",
    noMatches: "Ingenting samsvarer med søket",
    name: "Navn",
    place: "Sted",
    myFiles: "Mine filer",
    createdBy: "Opprettet av",
    updated: "Endret",
    rename: "Gi nytt navn",
    renamed: "Nytt navn lagret",
    cancel: "Avbryt",
    saveAsTitle: "Lagre fra OpenCAD",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenCAD med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenCAD bygger på CADCraft og annen programvare med åpen kildekode.",
    loading: "OpenCAD starter…",
    failed: "OpenCAD kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenCAD bygger på",
    builtOn: "Bygger på CADCraft",
    builtOnText: "OpenCAD er OpenBase.one-utgaven av CADCraft fra CADCraft-forfatterne. OpenBase.one bygger den fra CADCraft-utgivelsen v0.18.0 med navnet og ikonet til OpenCAD og kobler den til disken; koden forblir CADCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene CADCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenCAD",
    subtitle: "Rysunki DWG i DXF",
    document: "Rysunek",
    make: "Nowy rysunek",
    makeHint: "Pusty rysunek w OpenCAD",
    none: "Brak rysunków",
    noneHint: "Otwórz plik DWG lub DXF z dysku albo zacznij nowy rysunek.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenCAD",
    recent: "Ostatnio edytowane",
    search: "Szukaj",
    noMatches: "Nic nie pasuje do wyszukiwania",
    name: "Nazwa",
    place: "Miejsce",
    myFiles: "Moje pliki",
    createdBy: "Utworzone przez",
    updated: "Zmieniono",
    rename: "Zmień nazwę",
    renamed: "Zmieniono nazwę",
    cancel: "Anuluj",
    saveAsTitle: "Zapisz z OpenCAD",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenCAD za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenCAD opiera się na CADCraft i innym oprogramowaniu open source.",
    loading: "OpenCAD się uruchamia…",
    failed: "Nie udało się uruchomić OpenCAD: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenCAD",
    builtOn: "Oparte na CADCraft",
    builtOnText: "OpenCAD to wydanie CADCraft autorstwa twórców CADCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania CADCraft v0.18.0 z nazwą i ikoną OpenCAD i łączy z dyskiem; kod pozostaje kodem CADCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez CADCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
    components: "Składniki aplikacji",
    componentsHint: "Pakiety open source w aplikacji wokół edytora, z ich licencjami.",
  },
}

export function stringsFor(locale: string | undefined): Strings {
  const lang = (locale ?? 'en').toLowerCase().split('-')[0] ?? 'en'
  if (lang === 'no' || lang === 'nn') return STRINGS.nb
  return STRINGS[lang as keyof typeof STRINGS] ?? STRINGS.en
}

/** A page's title in the languages besides English, for mountApp. */
export function titles(key: keyof Strings): Record<string, string> {
  return { de: STRINGS.de[key], nb: STRINGS.nb[key], pl: STRINGS.pl[key] }
}

/** When a file changed, as a phone's file list says it: the time today, the day this year, else the date. */
export function whenText(iso: string, locale: string, now = new Date()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  if (at.toDateString() === now.toDateString()) return at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (at.getFullYear() === now.getFullYear()) return at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return at.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function errorText(err: unknown, t: Strings): string {
  return t.error.replace('{error}', () => (err instanceof Error ? err.message : String(err)))
}
