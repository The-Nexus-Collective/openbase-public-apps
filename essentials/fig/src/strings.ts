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
    title: "OpenFig",
    subtitle: "Interface design and prototypes",
    document: "Design",
    make: "New design",
    makeHint: "An empty canvas in OpenFig",
    none: "No designs yet",
    noneHint: "Open a Figma or Sketch file from your drive or start a new design.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenFig",
    recent: "Recent designs",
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
    saveAsTitle: "Save from OpenFig",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenFig with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenFig is built on FigCraft and other open-source software.",
    loading: "OpenFig is starting…",
    failed: "OpenFig could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenFig is built on",
    builtOn: "Built on FigCraft",
    builtOnText: "OpenFig is OpenBase.one’s edition of FigCraft, an interface design tool with frames, auto layout, components, styles and prototypes, by the FigCraft authors. OpenBase.one builds it from the FigCraft release v0.16.0 with OpenFig’s name and icon and connects it to the drive; the code stays FigCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates FigCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenFig",
    subtitle: "UI-Design und Prototypen",
    document: "Design",
    make: "Neues Design",
    makeHint: "Eine leere Arbeitsfläche in OpenFig",
    none: "Noch keine Designs",
    noneHint: "Öffne eine Figma- oder Sketch-Datei aus deinem Drive oder beginne ein neues Design.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenFig öffnen",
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
    saveAsTitle: "Aus OpenFig speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenFig mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenFig basiert auf FigCraft und weiterer Open-Source-Software.",
    loading: "OpenFig startet…",
    failed: "OpenFig konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenFig aufbaut",
    builtOn: "Basiert auf FigCraft",
    builtOnText: "OpenFig ist die OpenBase.one-Ausgabe von FigCraft der FigCraft-Autoren. OpenBase.one baut es aus dem FigCraft-Release v0.16.0 mit dem Namen und Icon von OpenFig und verbindet es mit dem Drive; der Code bleibt der von FigCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die FigCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenFig",
    subtitle: "Grensesnittdesign og prototyper",
    document: "Design",
    make: "Nytt design",
    makeHint: "Et tomt lerret i OpenFig",
    none: "Ingen design ennå",
    noneHint: "Åpne en Figma- eller Sketch-fil fra disken eller start et nytt design.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenFig",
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
    saveAsTitle: "Lagre fra OpenFig",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenFig med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenFig bygger på FigCraft og annen programvare med åpen kildekode.",
    loading: "OpenFig starter…",
    failed: "OpenFig kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenFig bygger på",
    builtOn: "Bygger på FigCraft",
    builtOnText: "OpenFig er OpenBase.one-utgaven av FigCraft fra FigCraft-forfatterne. OpenBase.one bygger den fra FigCraft-utgivelsen v0.16.0 med navnet og ikonet til OpenFig og kobler den til disken; koden forblir FigCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene FigCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenFig",
    subtitle: "Projektowanie interfejsów i prototypy",
    document: "Projekt",
    make: "Nowy projekt",
    makeHint: "Puste płótno w OpenFig",
    none: "Brak projektów",
    noneHint: "Otwórz plik Figma lub Sketch z dysku albo zacznij nowy projekt.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenFig",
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
    saveAsTitle: "Zapisz z OpenFig",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenFig za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenFig opiera się na FigCraft i innym oprogramowaniu open source.",
    loading: "OpenFig się uruchamia…",
    failed: "Nie udało się uruchomić OpenFig: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenFig",
    builtOn: "Oparte na FigCraft",
    builtOnText: "OpenFig to wydanie FigCraft autorstwa twórców FigCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania FigCraft v0.16.0 z nazwą i ikoną OpenFig i łączy z dyskiem; kod pozostaje kodem FigCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez FigCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
