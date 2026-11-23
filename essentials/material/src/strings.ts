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
    title: "OpenMaterial",
    subtitle: "Procedural materials",
    document: "Material",
    make: "New material",
    makeHint: "An empty graph in OpenMaterial",
    none: "No materials yet",
    noneHint: "Open an SBS or OpenMaterial package from your drive or start a new material.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenMaterial",
    recent: "Recent materials",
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
    saveAsTitle: "Save from OpenMaterial",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenMaterial with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenMaterial is built on MaterialCraft and other open-source software.",
    loading: "OpenMaterial is starting…",
    failed: "OpenMaterial could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenMaterial is built on",
    builtOn: "Built on MaterialCraft",
    builtOnText: "OpenMaterial is OpenBase.one’s edition of MaterialCraft, a node-based procedural material editor with a live 3D preview and texture map export, by the MaterialCraft authors. OpenBase.one builds it from the MaterialCraft release v0.2.0 with OpenMaterial’s name and icon and connects it to the drive; the code stays MaterialCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates MaterialCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenMaterial",
    subtitle: "Prozedurale Materialien",
    document: "Material",
    make: "Neues Material",
    makeHint: "Ein leerer Graph in OpenMaterial",
    none: "Noch keine Materialien",
    noneHint: "Öffne ein SBS- oder OpenMaterial-Paket aus deinem Drive oder beginne ein neues Material.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenMaterial öffnen",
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
    saveAsTitle: "Aus OpenMaterial speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenMaterial mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenMaterial basiert auf MaterialCraft und weiterer Open-Source-Software.",
    loading: "OpenMaterial startet…",
    failed: "OpenMaterial konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenMaterial aufbaut",
    builtOn: "Basiert auf MaterialCraft",
    builtOnText: "OpenMaterial ist die OpenBase.one-Ausgabe von MaterialCraft der MaterialCraft-Autoren. OpenBase.one baut es aus dem MaterialCraft-Release v0.2.0 mit dem Namen und Icon von OpenMaterial und verbindet es mit dem Drive; der Code bleibt der von MaterialCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die MaterialCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenMaterial",
    subtitle: "Prosedyriske materialer",
    document: "Materiale",
    make: "Nytt materiale",
    makeHint: "En tom graf i OpenMaterial",
    none: "Ingen materialer ennå",
    noneHint: "Åpne en SBS- eller OpenMaterial-pakke fra disken eller start et nytt materiale.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenMaterial",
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
    saveAsTitle: "Lagre fra OpenMaterial",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenMaterial med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenMaterial bygger på MaterialCraft og annen programvare med åpen kildekode.",
    loading: "OpenMaterial starter…",
    failed: "OpenMaterial kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenMaterial bygger på",
    builtOn: "Bygger på MaterialCraft",
    builtOnText: "OpenMaterial er OpenBase.one-utgaven av MaterialCraft fra MaterialCraft-forfatterne. OpenBase.one bygger den fra MaterialCraft-utgivelsen v0.2.0 med navnet og ikonet til OpenMaterial og kobler den til disken; koden forblir MaterialCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene MaterialCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenMaterial",
    subtitle: "Materiały proceduralne",
    document: "Materiał",
    make: "Nowy materiał",
    makeHint: "Pusty graf w OpenMaterial",
    none: "Brak materiałów",
    noneHint: "Otwórz pakiet SBS lub OpenMaterial z dysku albo zacznij nowy materiał.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenMaterial",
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
    saveAsTitle: "Zapisz z OpenMaterial",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenMaterial za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenMaterial opiera się na MaterialCraft i innym oprogramowaniu open source.",
    loading: "OpenMaterial się uruchamia…",
    failed: "Nie udało się uruchomić OpenMaterial: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenMaterial",
    builtOn: "Oparte na MaterialCraft",
    builtOnText: "OpenMaterial to wydanie MaterialCraft autorstwa twórców MaterialCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania MaterialCraft v0.2.0 z nazwą i ikoną OpenMaterial i łączy z dyskiem; kod pozostaje kodem MaterialCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez MaterialCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
