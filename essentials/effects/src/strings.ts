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
    title: "OpenEffects",
    subtitle: "Motion graphics and effects",
    document: "Composition",
    make: "New composition",
    makeHint: "An empty timeline in OpenEffects",
    none: "No compositions yet",
    noneHint: "Start a composition or open a project from your drive.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenEffects",
    recent: "Recent compositions",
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
    saveAsTitle: "Save from OpenEffects",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenEffects with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenEffects is built on EffectCraft and other open-source software.",
    loading: "OpenEffects is starting…",
    failed: "OpenEffects could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenEffects is built on",
    builtOn: "Built on EffectCraft",
    builtOnText: "OpenEffects is OpenBase.one’s edition of EffectCraft, a compositor for motion graphics with keyframes, layers, masks, effects and video export, by the EffectCraft authors. OpenBase.one builds it from the EffectCraft release v0.22.0 with OpenEffects’s name and icon and connects it to the drive; the code stays EffectCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates EffectCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenEffects",
    subtitle: "Motion Graphics und Effekte",
    document: "Komposition",
    make: "Neue Komposition",
    makeHint: "Eine leere Zeitleiste in OpenEffects",
    none: "Noch keine Kompositionen",
    noneHint: "Beginne eine Komposition oder öffne ein Projekt aus deinem Drive.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenEffects öffnen",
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
    saveAsTitle: "Aus OpenEffects speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenEffects mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenEffects basiert auf EffectCraft und weiterer Open-Source-Software.",
    loading: "OpenEffects startet…",
    failed: "OpenEffects konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenEffects aufbaut",
    builtOn: "Basiert auf EffectCraft",
    builtOnText: "OpenEffects ist die OpenBase.one-Ausgabe von EffectCraft der EffectCraft-Autoren. OpenBase.one baut es aus dem EffectCraft-Release v0.22.0 mit dem Namen und Icon von OpenEffects und verbindet es mit dem Drive; der Code bleibt der von EffectCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die EffectCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenEffects",
    subtitle: "Bevegelig grafikk og effekter",
    document: "Komposisjon",
    make: "Ny komposisjon",
    makeHint: "En tom tidslinje i OpenEffects",
    none: "Ingen komposisjoner ennå",
    noneHint: "Start en komposisjon eller åpne et prosjekt fra disken.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenEffects",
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
    saveAsTitle: "Lagre fra OpenEffects",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenEffects med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenEffects bygger på EffectCraft og annen programvare med åpen kildekode.",
    loading: "OpenEffects starter…",
    failed: "OpenEffects kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenEffects bygger på",
    builtOn: "Bygger på EffectCraft",
    builtOnText: "OpenEffects er OpenBase.one-utgaven av EffectCraft fra EffectCraft-forfatterne. OpenBase.one bygger den fra EffectCraft-utgivelsen v0.22.0 med navnet og ikonet til OpenEffects og kobler den til disken; koden forblir EffectCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene EffectCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenEffects",
    subtitle: "Animacja i efekty wizualne",
    document: "Kompozycja",
    make: "Nowa kompozycja",
    makeHint: "Pusta oś czasu w OpenEffects",
    none: "Brak kompozycji",
    noneHint: "Zacznij kompozycję albo otwórz projekt z dysku.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenEffects",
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
    saveAsTitle: "Zapisz z OpenEffects",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenEffects za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenEffects opiera się na EffectCraft i innym oprogramowaniu open source.",
    loading: "OpenEffects się uruchamia…",
    failed: "Nie udało się uruchomić OpenEffects: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenEffects",
    builtOn: "Oparte na EffectCraft",
    builtOnText: "OpenEffects to wydanie EffectCraft autorstwa twórców EffectCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania EffectCraft v0.22.0 z nazwą i ikoną OpenEffects i łączy z dyskiem; kod pozostaje kodem EffectCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez EffectCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
