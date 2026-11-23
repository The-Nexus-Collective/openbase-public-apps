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
    title: "OpenSound",
    subtitle: "Record, edit and mix audio",
    document: "Session",
    make: "New session",
    makeHint: "Empty tracks in OpenSound",
    none: "No audio yet",
    noneHint: "Open an audio file or a session from your drive, or start a new one.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenSound",
    recent: "Recent sessions",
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
    saveAsTitle: "Save from OpenSound",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenSound with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenSound is built on SoundCraft and other open-source software.",
    loading: "OpenSound is starting…",
    failed: "OpenSound could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenSound is built on",
    builtOn: "Built on SoundCraft",
    builtOnText: "OpenSound is OpenBase.one’s edition of SoundCraft, a digital audio workstation with audio and MIDI tracks, instruments, effects and automation, by the SoundCraft authors. OpenBase.one builds it from the SoundCraft release v0.18.0 with OpenSound’s name and icon and connects it to the drive; the code stays SoundCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates SoundCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenSound",
    subtitle: "Audio aufnehmen, schneiden, mischen",
    document: "Session",
    make: "Neue Session",
    makeHint: "Leere Spuren in OpenSound",
    none: "Noch kein Audio",
    noneHint: "Öffne eine Audiodatei oder Session aus deinem Drive oder beginne eine neue.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenSound öffnen",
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
    saveAsTitle: "Aus OpenSound speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenSound mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenSound basiert auf SoundCraft und weiterer Open-Source-Software.",
    loading: "OpenSound startet…",
    failed: "OpenSound konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenSound aufbaut",
    builtOn: "Basiert auf SoundCraft",
    builtOnText: "OpenSound ist die OpenBase.one-Ausgabe von SoundCraft der SoundCraft-Autoren. OpenBase.one baut es aus dem SoundCraft-Release v0.18.0 mit dem Namen und Icon von OpenSound und verbindet es mit dem Drive; der Code bleibt der von SoundCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die SoundCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenSound",
    subtitle: "Ta opp, rediger og miks lyd",
    document: "Økt",
    make: "Ny økt",
    makeHint: "Tomme spor i OpenSound",
    none: "Ingen lyd ennå",
    noneHint: "Åpne en lydfil eller en økt fra disken, eller start en ny.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenSound",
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
    saveAsTitle: "Lagre fra OpenSound",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenSound med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenSound bygger på SoundCraft og annen programvare med åpen kildekode.",
    loading: "OpenSound starter…",
    failed: "OpenSound kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenSound bygger på",
    builtOn: "Bygger på SoundCraft",
    builtOnText: "OpenSound er OpenBase.one-utgaven av SoundCraft fra SoundCraft-forfatterne. OpenBase.one bygger den fra SoundCraft-utgivelsen v0.18.0 med navnet og ikonet til OpenSound og kobler den til disken; koden forblir SoundCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene SoundCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenSound",
    subtitle: "Nagrywaj, edytuj i miksuj dźwięk",
    document: "Sesja",
    make: "Nowa sesja",
    makeHint: "Puste ścieżki w OpenSound",
    none: "Brak nagrań",
    noneHint: "Otwórz plik audio lub sesję z dysku albo zacznij nową.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenSound",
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
    saveAsTitle: "Zapisz z OpenSound",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenSound za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenSound opiera się na SoundCraft i innym oprogramowaniu open source.",
    loading: "OpenSound się uruchamia…",
    failed: "Nie udało się uruchomić OpenSound: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenSound",
    builtOn: "Oparte na SoundCraft",
    builtOnText: "OpenSound to wydanie SoundCraft autorstwa twórców SoundCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania SoundCraft v0.18.0 z nazwą i ikoną OpenSound i łączy z dyskiem; kod pozostaje kodem SoundCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez SoundCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
