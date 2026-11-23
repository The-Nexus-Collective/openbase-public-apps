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
    title: "OpenDesign",
    subtitle: "Page layout and publishing",
    document: "Layout",
    make: "New layout",
    makeHint: "A blank document in OpenDesign",
    none: "No layouts yet",
    noneHint: "Open an IDML file from your drive or start a new layout.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenDesign",
    recent: "Recent layouts",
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
    saveAsTitle: "Save from OpenDesign",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenDesign with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenDesign is built on DesignCraft and other open-source software.",
    loading: "OpenDesign is starting…",
    failed: "OpenDesign could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenDesign is built on",
    builtOn: "Built on DesignCraft",
    builtOnText: "OpenDesign is OpenBase.one’s edition of DesignCraft, a page layout app with master pages, linked text frames, paragraph styles and PDF export, by the DesignCraft authors. OpenBase.one builds it from the DesignCraft release v0.18.0 with OpenDesign’s name and icon and connects it to the drive; the code stays DesignCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates DesignCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenDesign",
    subtitle: "Layout und Satz",
    document: "Layout",
    make: "Neues Layout",
    makeHint: "Ein leeres Dokument in OpenDesign",
    none: "Noch keine Layouts",
    noneHint: "Öffne eine IDML-Datei aus deinem Drive oder beginne ein neues Layout.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenDesign öffnen",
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
    saveAsTitle: "Aus OpenDesign speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenDesign mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenDesign basiert auf DesignCraft und weiterer Open-Source-Software.",
    loading: "OpenDesign startet…",
    failed: "OpenDesign konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenDesign aufbaut",
    builtOn: "Basiert auf DesignCraft",
    builtOnText: "OpenDesign ist die OpenBase.one-Ausgabe von DesignCraft der DesignCraft-Autoren. OpenBase.one baut es aus dem DesignCraft-Release v0.18.0 mit dem Namen und Icon von OpenDesign und verbindet es mit dem Drive; der Code bleibt der von DesignCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die DesignCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenDesign",
    subtitle: "Sideombrekking og publisering",
    document: "Oppsett",
    make: "Nytt oppsett",
    makeHint: "Et tomt dokument i OpenDesign",
    none: "Ingen oppsett ennå",
    noneHint: "Åpne en IDML-fil fra disken eller start et nytt oppsett.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenDesign",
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
    saveAsTitle: "Lagre fra OpenDesign",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenDesign med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenDesign bygger på DesignCraft og annen programvare med åpen kildekode.",
    loading: "OpenDesign starter…",
    failed: "OpenDesign kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenDesign bygger på",
    builtOn: "Bygger på DesignCraft",
    builtOnText: "OpenDesign er OpenBase.one-utgaven av DesignCraft fra DesignCraft-forfatterne. OpenBase.one bygger den fra DesignCraft-utgivelsen v0.18.0 med navnet og ikonet til OpenDesign og kobler den til disken; koden forblir DesignCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene DesignCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenDesign",
    subtitle: "Skład i publikacje",
    document: "Układ",
    make: "Nowy układ",
    makeHint: "Pusty dokument w OpenDesign",
    none: "Brak układów",
    noneHint: "Otwórz plik IDML z dysku albo zacznij nowy układ.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenDesign",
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
    saveAsTitle: "Zapisz z OpenDesign",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenDesign za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenDesign opiera się na DesignCraft i innym oprogramowaniu open source.",
    loading: "OpenDesign się uruchamia…",
    failed: "Nie udało się uruchomić OpenDesign: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenDesign",
    builtOn: "Oparte na DesignCraft",
    builtOnText: "OpenDesign to wydanie DesignCraft autorstwa twórców DesignCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania DesignCraft v0.18.0 z nazwą i ikoną OpenDesign i łączy z dyskiem; kod pozostaje kodem DesignCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez DesignCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
