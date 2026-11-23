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
    title: "OpenTexture",
    subtitle: "Texture painting for 3D models",
    document: "Model",
    make: "New project",
    makeHint: "Start with the sample model",
    none: "No models yet",
    noneHint: "Open a GLB, FBX or OBJ model from your drive to paint on it.",
    start: "Start",
    open: "Open from drive",
    openHint: "Pick a file from your files or a shared drive",
    openTitle: "Open in OpenTexture",
    recent: "Recent models",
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
    saveAsTitle: "Save from OpenTexture",
    saved: "Saved to your drive: {name}",
    notSaved: "Not saved: {error}",
    error: "Something went wrong: {error}",
    desktop: "Also on your computer: install OpenTexture with the OpenBase.one launcher – same files, same sign-in, same assistant.",
    licensesFooter: "OpenTexture is built on TextureCraft and other open-source software.",
    loading: "OpenTexture is starting…",
    failed: "OpenTexture could not start: {error}",
    licenses: "Open-source licenses",
    licensesSubtitle: "What OpenTexture is built on",
    builtOn: "Built on TextureCraft",
    builtOnText: "OpenTexture is OpenBase.one’s edition of TextureCraft, a 3D texture painting app with paint layers, smart materials, masks and map baking, by the TextureCraft authors. OpenBase.one builds it from the TextureCraft release v0.4.0 with OpenTexture’s name and icon and connects it to the drive; the code stays TextureCraft’s, under MIT OR Apache-2.0.",
    crates: "The browser version also contains the Rust crates TextureCraft uses; their licenses ship with it in THIRD-PARTY-LICENSES.txt.",
    components: "Components of the app",
    componentsHint: "The open-source packages in the app around the editor, with their licenses.",
  },
  de: {
    title: "OpenTexture",
    subtitle: "Texturen auf 3D-Modelle malen",
    document: "Modell",
    make: "Neues Projekt",
    makeHint: "Mit dem Beispielmodell beginnen",
    none: "Noch keine Modelle",
    noneHint: "Öffne ein GLB-, FBX- oder OBJ-Modell aus deinem Drive, um darauf zu malen.",
    start: "Starten",
    open: "Aus Drive öffnen",
    openHint: "Eine Datei aus deinen Dateien oder einer Ablage wählen",
    openTitle: "In OpenTexture öffnen",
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
    saveAsTitle: "Aus OpenTexture speichern",
    saved: "In deinem Drive gespeichert: {name}",
    notSaved: "Nicht gespeichert: {error}",
    error: "Etwas ist schiefgelaufen: {error}",
    desktop: "Auch auf deinem Computer: Installiere OpenTexture mit dem OpenBase.one-Launcher – dieselben Dateien, dieselbe Anmeldung, derselbe Assistent.",
    licensesFooter: "OpenTexture basiert auf TextureCraft und weiterer Open-Source-Software.",
    loading: "OpenTexture startet…",
    failed: "OpenTexture konnte nicht starten: {error}",
    licenses: "Open-Source-Lizenzen",
    licensesSubtitle: "Worauf OpenTexture aufbaut",
    builtOn: "Basiert auf TextureCraft",
    builtOnText: "OpenTexture ist die OpenBase.one-Ausgabe von TextureCraft der TextureCraft-Autoren. OpenBase.one baut es aus dem TextureCraft-Release v0.4.0 mit dem Namen und Icon von OpenTexture und verbindet es mit dem Drive; der Code bleibt der von TextureCraft, unter MIT OR Apache-2.0.",
    crates: "Die Browser-Version enthält außerdem die Rust-Crates, die TextureCraft nutzt; ihre Lizenzen liegen ihr in THIRD-PARTY-LICENSES.txt bei.",
    components: "Bestandteile der App",
    componentsHint: "Die Open-Source-Pakete der App rund um den Editor, mit ihren Lizenzen.",
  },
  nb: {
    title: "OpenTexture",
    subtitle: "Teksturmaling for 3D-modeller",
    document: "Modell",
    make: "Nytt prosjekt",
    makeHint: "Start med eksempelmodellen",
    none: "Ingen modeller ennå",
    noneHint: "Åpne en GLB-, FBX- eller OBJ-modell fra disken for å male på den.",
    start: "Start",
    open: "Åpne fra disken",
    openHint: "Velg en fil fra filene dine eller en delt disk",
    openTitle: "Åpne i OpenTexture",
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
    saveAsTitle: "Lagre fra OpenTexture",
    saved: "Lagret på disken din: {name}",
    notSaved: "Ikke lagret: {error}",
    error: "Noe gikk galt: {error}",
    desktop: "Også på datamaskinen: Installer OpenTexture med OpenBase.one-startprogrammet – de samme filene, samme pålogging, samme assistent.",
    licensesFooter: "OpenTexture bygger på TextureCraft og annen programvare med åpen kildekode.",
    loading: "OpenTexture starter…",
    failed: "OpenTexture kunne ikke starte: {error}",
    licenses: "Lisenser for åpen kildekode",
    licensesSubtitle: "Hva OpenTexture bygger på",
    builtOn: "Bygger på TextureCraft",
    builtOnText: "OpenTexture er OpenBase.one-utgaven av TextureCraft fra TextureCraft-forfatterne. OpenBase.one bygger den fra TextureCraft-utgivelsen v0.4.0 med navnet og ikonet til OpenTexture og kobler den til disken; koden forblir TextureCrafts, under MIT OR Apache-2.0.",
    crates: "Nettleserversjonen inneholder også Rust-pakkene TextureCraft bruker; lisensene følger med i THIRD-PARTY-LICENSES.txt.",
    components: "Komponenter i appen",
    componentsHint: "Pakkene med åpen kildekode i appen rundt redigeringsverktøyet, med lisensene sine.",
  },
  pl: {
    title: "OpenTexture",
    subtitle: "Malowanie tekstur na modelach 3D",
    document: "Model",
    make: "Nowy projekt",
    makeHint: "Zacznij od przykładowego modelu",
    none: "Brak modeli",
    noneHint: "Otwórz model GLB, FBX lub OBJ z dysku, aby na nim malować.",
    start: "Start",
    open: "Otwórz z dysku",
    openHint: "Wybierz plik ze swoich plików lub dysku współdzielonego",
    openTitle: "Otwórz w OpenTexture",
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
    saveAsTitle: "Zapisz z OpenTexture",
    saved: "Zapisano na dysku: {name}",
    notSaved: "Nie zapisano: {error}",
    error: "Coś poszło nie tak: {error}",
    desktop: "Także na komputerze: zainstaluj OpenTexture za pomocą programu uruchamiającego OpenBase.one – te same pliki, to samo logowanie, ten sam asystent.",
    licensesFooter: "OpenTexture opiera się na TextureCraft i innym oprogramowaniu open source.",
    loading: "OpenTexture się uruchamia…",
    failed: "Nie udało się uruchomić OpenTexture: {error}",
    licenses: "Licencje open source",
    licensesSubtitle: "Na czym opiera się OpenTexture",
    builtOn: "Oparte na TextureCraft",
    builtOnText: "OpenTexture to wydanie TextureCraft autorstwa twórców TextureCraft przygotowane przez OpenBase.one. OpenBase.one buduje je z wydania TextureCraft v0.4.0 z nazwą i ikoną OpenTexture i łączy z dyskiem; kod pozostaje kodem TextureCraft, na licencji MIT OR Apache-2.0.",
    crates: "Wersja przeglądarkowa zawiera też biblioteki Rust używane przez TextureCraft; ich licencje są dołączone w THIRD-PARTY-LICENSES.txt.",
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
