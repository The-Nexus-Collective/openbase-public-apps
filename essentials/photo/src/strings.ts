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
    title: "OpenPhoto",
    subtitle: "Image editing for your drive",
    document: "Image",
    make: "New image",
    makeHint: "An empty canvas in OpenPhoto",
    none: "No images yet",
    noneHint: "Open an image from your drive or start a new one.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenPhoto",
    recent: "Recent images",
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
    saveAsTitle: "Save from OpenPhoto",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenPhoto with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenPhoto is built on PhotoCraft and other open-source software.",
    loading: "OpenPhoto is starting…",
    failed: "OpenPhoto could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenPhoto is built on",
    builtOn: "Built on PhotoCraft",
    builtOnText: "OpenPhoto is OpenBase.one’s edition of PhotoCraft, an image editor with layers, masks, adjustments, filters and brushes, by the PhotoCraft authors. OpenBase.one builds it from the PhotoCraft release v0.21.0 with OpenPhoto’s name and icon and connects it to the drive; the code stays PhotoCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates PhotoCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenPhoto",
    subtitle: "Bildbearbeitung für deinen Drive",
    document: "Bild",
    make: "Neues Bild",
    makeHint: "Eine leere Leinwand in OpenPhoto",
    none: "Noch keine Bilder",
    noneHint: "Öffne ein Bild aus deinem Drive oder lege ein neues an.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenPhoto öffnen",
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
    saveAsTitle: "Aus OpenPhoto speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenPhoto mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenPhoto basiert auf PhotoCraft und weiterer Open-Source-Software.",
    loading: "OpenPhoto startet…",
    failed: "OpenPhoto konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenPhoto aufbaut",
    builtOn: "Basiert auf PhotoCraft",
    builtOnText: "OpenPhoto ist die OpenBase.one-Ausgabe von PhotoCraft der PhotoCraft-Autoren. OpenBase.one baut es aus dem PhotoCraft-Release v0.21.0 mit dem Namen und Icon von OpenPhoto und verbindet es mit dem Drive; der Code bleibt der von PhotoCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die PhotoCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenPhoto",
    subtitle: "Bilderedigering for disken din",
    document: "Bilde",
    make: "Nytt bilde",
    makeHint: "Et tomt lerret i OpenPhoto",
    none: "Ingen bilder ennå",
    noneHint: "Åpne et bilde fra disken eller start et nytt.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenPhoto",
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
    saveAsTitle: "Lagre fra OpenPhoto",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenPhoto med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenPhoto bygger på PhotoCraft og annen programvare med åpen kildekode.",
    loading: "OpenPhoto starter…",
    failed: "OpenPhoto kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenPhoto bygger på",
    builtOn: "Bygger på PhotoCraft",
    builtOnText: "OpenPhoto er OpenBase.one-utgaven av PhotoCraft fra PhotoCraft-forfatterne. OpenBase.one bygger den fra PhotoCraft-utgivelsen v0.21.0 med navnet og ikonet til OpenPhoto og kobler den til disken; koden forblir PhotoCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene PhotoCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenPhoto",
    subtitle: "Edycja obrazów na Twoim dysku",
    document: "Obraz",
    make: "Nowy obraz",
    makeHint: "Puste płótno w OpenPhoto",
    none: "Brak obrazów",
    noneHint: "Otwórz obraz z dysku lub zacznij nowy.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenPhoto",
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
    saveAsTitle: "Zapisz z OpenPhoto",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenPhoto za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenPhoto opiera się na PhotoCraft i innym oprogramowaniu open source.",
    loading: "OpenPhoto się uruchamia…",
    failed: "Nie udało się uruchomić OpenPhoto: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenPhoto",
    builtOn: "Oparte na PhotoCraft",
    builtOnText: "OpenPhoto to wydanie PhotoCraft autorstwa twórców PhotoCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania PhotoCraft v0.21.0 z nazwą i ikoną OpenPhoto i łączy z dyskiem; kod pozostaje kodem PhotoCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez PhotoCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
