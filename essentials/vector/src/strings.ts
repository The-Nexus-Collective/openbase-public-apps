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
    title: "OpenVector",
    subtitle: "Vector graphics for your drive",
    document: "Graphic",
    make: "New graphic",
    makeHint: "An empty artboard in OpenVector",
    none: "No graphics yet",
    noneHint: "Open an SVG or AI file from your drive or start a new one.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenVector",
    recent: "Recent graphics",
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
    saveAsTitle: "Save from OpenVector",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenVector with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenVector is built on VectorCraft and other open-source software.",
    loading: "OpenVector is starting…",
    failed: "OpenVector could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenVector is built on",
    builtOn: "Built on VectorCraft",
    builtOnText: "OpenVector is OpenBase.one’s edition of VectorCraft, a vector illustration app with pen paths, shapes, gradients, type and artboards, by the VectorCraft authors. OpenBase.one builds it from the VectorCraft release v0.22.0 with OpenVector’s name and icon and connects it to the drive; the code stays VectorCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates VectorCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenVector",
    subtitle: "Vektorgrafik für deinen Drive",
    document: "Grafik",
    make: "Neue Grafik",
    makeHint: "Eine leere Zeichenfläche in OpenVector",
    none: "Noch keine Grafiken",
    noneHint: "Öffne eine SVG- oder AI-Datei aus deinem Drive oder beginne eine neue.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenVector öffnen",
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
    saveAsTitle: "Aus OpenVector speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenVector mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenVector basiert auf VectorCraft und weiterer Open-Source-Software.",
    loading: "OpenVector startet…",
    failed: "OpenVector konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenVector aufbaut",
    builtOn: "Basiert auf VectorCraft",
    builtOnText: "OpenVector ist die OpenBase.one-Ausgabe von VectorCraft der VectorCraft-Autoren. OpenBase.one baut es aus dem VectorCraft-Release v0.22.0 mit dem Namen und Icon von OpenVector und verbindet es mit dem Drive; der Code bleibt der von VectorCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die VectorCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenVector",
    subtitle: "Vektorgrafikk for disken din",
    document: "Grafikk",
    make: "Ny grafikk",
    makeHint: "En tom tegneflate i OpenVector",
    none: "Ingen grafikk ennå",
    noneHint: "Åpne en SVG- eller AI-fil fra disken eller start en ny.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenVector",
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
    saveAsTitle: "Lagre fra OpenVector",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenVector med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenVector bygger på VectorCraft og annen programvare med åpen kildekode.",
    loading: "OpenVector starter…",
    failed: "OpenVector kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenVector bygger på",
    builtOn: "Bygger på VectorCraft",
    builtOnText: "OpenVector er OpenBase.one-utgaven av VectorCraft fra VectorCraft-forfatterne. OpenBase.one bygger den fra VectorCraft-utgivelsen v0.22.0 med navnet og ikonet til OpenVector og kobler den til disken; koden forblir VectorCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene VectorCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenVector",
    subtitle: "Grafika wektorowa na Twoim dysku",
    document: "Grafika",
    make: "Nowa grafika",
    makeHint: "Pusty obszar rysowania w OpenVector",
    none: "Brak grafik",
    noneHint: "Otwórz plik SVG lub AI z dysku albo zacznij nowy.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenVector",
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
    saveAsTitle: "Zapisz z OpenVector",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenVector za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenVector opiera się na VectorCraft i innym oprogramowaniu open source.",
    loading: "OpenVector się uruchamia…",
    failed: "Nie udało się uruchomić OpenVector: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenVector",
    builtOn: "Oparte na VectorCraft",
    builtOnText: "OpenVector to wydanie VectorCraft autorstwa twórców VectorCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania VectorCraft v0.22.0 z nazwą i ikoną OpenVector i łączy z dyskiem; kod pozostaje kodem VectorCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez VectorCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
