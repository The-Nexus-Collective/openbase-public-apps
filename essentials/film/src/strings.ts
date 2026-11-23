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
    title: "OpenFilm",
    subtitle: "Video editing for your drive",
    document: "Project",
    make: "New project",
    makeHint: "An empty timeline in OpenFilm",
    none: "No videos yet",
    noneHint: "Open a video or a project from your drive, or start a new one.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenFilm",
    recent: "Recent projects",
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
    saveAsTitle: "Save from OpenFilm",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenFilm with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenFilm is built on FilmCraft and other open-source software.",
    loading: "OpenFilm is starting…",
    failed: "OpenFilm could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenFilm is built on",
    builtOn: "Built on FilmCraft",
    builtOnText: "OpenFilm is OpenBase.one’s edition of FilmCraft, a non-linear video editor with a multitrack timeline, trimming, transitions, titles and colour, by the FilmCraft authors. OpenBase.one builds it from the FilmCraft release v0.18.0 with OpenFilm’s name and icon and connects it to the drive; the code stays FilmCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates FilmCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenFilm",
    subtitle: "Videoschnitt für deinen Drive",
    document: "Projekt",
    make: "Neues Projekt",
    makeHint: "Eine leere Zeitleiste in OpenFilm",
    none: "Noch keine Videos",
    noneHint: "Öffne ein Video oder Projekt aus deinem Drive oder beginne ein neues.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenFilm öffnen",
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
    saveAsTitle: "Aus OpenFilm speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenFilm mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenFilm basiert auf FilmCraft und weiterer Open-Source-Software.",
    loading: "OpenFilm startet…",
    failed: "OpenFilm konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenFilm aufbaut",
    builtOn: "Basiert auf FilmCraft",
    builtOnText: "OpenFilm ist die OpenBase.one-Ausgabe von FilmCraft der FilmCraft-Autoren. OpenBase.one baut es aus dem FilmCraft-Release v0.18.0 mit dem Namen und Icon von OpenFilm und verbindet es mit dem Drive; der Code bleibt der von FilmCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die FilmCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenFilm",
    subtitle: "Videoredigering for disken din",
    document: "Prosjekt",
    make: "Nytt prosjekt",
    makeHint: "En tom tidslinje i OpenFilm",
    none: "Ingen videoer ennå",
    noneHint: "Åpne en video eller et prosjekt fra disken, eller start et nytt.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenFilm",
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
    saveAsTitle: "Lagre fra OpenFilm",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenFilm med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenFilm bygger på FilmCraft og annen programvare med åpen kildekode.",
    loading: "OpenFilm starter…",
    failed: "OpenFilm kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenFilm bygger på",
    builtOn: "Bygger på FilmCraft",
    builtOnText: "OpenFilm er OpenBase.one-utgaven av FilmCraft fra FilmCraft-forfatterne. OpenBase.one bygger den fra FilmCraft-utgivelsen v0.18.0 med navnet og ikonet til OpenFilm og kobler den til disken; koden forblir FilmCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene FilmCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenFilm",
    subtitle: "Montaż wideo na Twoim dysku",
    document: "Projekt",
    make: "Nowy projekt",
    makeHint: "Pusta oś czasu w OpenFilm",
    none: "Brak filmów",
    noneHint: "Otwórz film lub projekt z dysku albo zacznij nowy.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenFilm",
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
    saveAsTitle: "Zapisz z OpenFilm",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenFilm za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenFilm opiera się na FilmCraft i innym oprogramowaniu open source.",
    loading: "OpenFilm się uruchamia…",
    failed: "Nie udało się uruchomić OpenFilm: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenFilm",
    builtOn: "Oparte na FilmCraft",
    builtOnText: "OpenFilm to wydanie FilmCraft autorstwa twórców FilmCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania FilmCraft v0.18.0 z nazwą i ikoną OpenFilm i łączy z dyskiem; kod pozostaje kodem FilmCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez FilmCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
