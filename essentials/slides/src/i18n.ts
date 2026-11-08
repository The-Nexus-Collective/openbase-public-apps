import { useShellContext } from '@openbase/app-sdk/ui'

const en = {
  app: 'OpenSlides',
  subtitle: 'PowerPoint presentations in your drive',
  newDocument: 'New presentation',
  open: 'Open from drive',
  openTitle: 'Open a presentation',
  untitled: 'Untitled presentation',
  name: 'Name',
  updated: 'Changed',
  size: 'Size',
  rename: 'Rename',
  renamed: 'Renamed',
  cancel: 'Cancel',
  noDocuments: 'No presentations yet',
  noDocumentsHint: 'Create one, or open a .pptx from your drive or your computer.',
  document: 'Presentation',
  error: 'Something went wrong',
  licenses: 'Open-source licenses',
  licensesSubtitle: 'The open-source software inside {app}',
  builtOn: 'Built on BetterOffice',
  builtOnText: 'The editor and the file engine of {app} come from BetterOffice, an open-source office suite for the web by The OpenOOXML Project, licensed under the Apache License 2.0.',
  components: 'Components and licenses',
  componentsHint: 'Every open-source component this app ships, with its license and the full license text.',
  licensesFooter: 'Built on BetterOffice, open source under Apache-2.0.',
  search: 'Search presentations',
  noMatches: 'No presentation matches',
  start: 'Start a new presentation',
  blank: 'Blank presentation',
  blankHint: 'Just a title slide',
  recent: 'Recent presentations',
  place: 'Location',
  myFiles: 'My files',
  createdBy: 'Created by',
}

export type Strings = typeof en

const de: Strings = {
  app: 'OpenSlides',
  subtitle: 'PowerPoint-Präsentationen in deinem Drive',
  newDocument: 'Neue Präsentation',
  open: 'Aus Drive öffnen',
  openTitle: 'Präsentation öffnen',
  untitled: 'Unbenannte Präsentation',
  name: 'Name',
  updated: 'Geändert',
  size: 'Größe',
  rename: 'Umbenennen',
  renamed: 'Umbenannt',
  cancel: 'Abbrechen',
  noDocuments: 'Noch keine Präsentationen',
  noDocumentsHint: 'Leg eine an oder öffne eine .pptx aus deinem Drive oder von deinem Computer.',
  document: 'Präsentation',
  error: 'Etwas ist schiefgelaufen',
  licenses: 'Open-Source-Lizenzen',
  licensesSubtitle: 'Die Open-Source-Software in {app}',
  builtOn: 'Basiert auf BetterOffice',
  builtOnText: 'Der Editor und die Datei-Engine von {app} stammen aus BetterOffice, einer Open-Source-Office-Suite für das Web von The OpenOOXML Project, lizenziert unter der Apache License 2.0.',
  components: 'Komponenten und Lizenzen',
  componentsHint: 'Jede Open-Source-Komponente dieser App mit ihrer Lizenz und dem vollständigen Lizenztext.',
  licensesFooter: 'Basiert auf BetterOffice, Open Source unter Apache-2.0.',
  search: 'Präsentationen durchsuchen',
  noMatches: 'Keine Präsentation passt',
  start: 'Neue Präsentation beginnen',
  blank: 'Leere Präsentation',
  blankHint: 'Nur eine Titelfolie',
  recent: 'Zuletzt geändert',
  place: 'Ort',
  myFiles: 'Meine Dateien',
  createdBy: 'Erstellt von',
}

const pl: Strings = {
  app: 'OpenSlides',
  subtitle: 'Prezentacje PowerPoint na Twoim dysku',
  newDocument: 'Nowa prezentacja',
  open: 'Otwórz z dysku',
  openTitle: 'Otwórz prezentację',
  untitled: 'Prezentacja bez tytułu',
  name: 'Nazwa',
  updated: 'Zmieniono',
  size: 'Rozmiar',
  rename: 'Zmień nazwę',
  renamed: 'Zmieniono nazwę',
  cancel: 'Anuluj',
  noDocuments: 'Brak prezentacji',
  noDocumentsHint: 'Utwórz nowy albo otwórz plik .pptx z dysku lub komputera.',
  document: 'Prezentacja',
  error: 'Coś poszło nie tak',
  licenses: 'Licencje open source',
  licensesSubtitle: 'Oprogramowanie open source w {app}',
  builtOn: 'Oparte na BetterOffice',
  builtOnText: 'Edytor i silnik plików {app} pochodzą z BetterOffice, pakietu biurowego open source dla przeglądarki od The OpenOOXML Project, na licencji Apache License 2.0.',
  components: 'Komponenty i licencje',
  componentsHint: 'Każdy komponent open source tej aplikacji z licencją i pełnym tekstem licencji.',
  licensesFooter: 'Oparte na BetterOffice, open source na licencji Apache-2.0.',
  search: 'Szukaj prezentacji',
  noMatches: 'Żadna prezentacja nie pasuje',
  start: 'Utwórz nową prezentację',
  blank: 'Pusta prezentacja',
  blankHint: 'Tylko slajd tytułowy',
  recent: 'Ostatnio zmieniane',
  place: 'Lokalizacja',
  myFiles: 'Moje pliki',
  createdBy: 'Utworzył(a)',
}

const nb: Strings = {
  app: 'OpenSlides',
  subtitle: 'PowerPoint-presentasjoner i disken din',
  newDocument: 'Ny presentasjon',
  open: 'Åpne fra disken',
  openTitle: 'Åpne en presentasjon',
  untitled: 'Presentasjon uten navn',
  name: 'Navn',
  updated: 'Endret',
  size: 'Størrelse',
  rename: 'Gi nytt navn',
  renamed: 'Nytt navn lagret',
  cancel: 'Avbryt',
  noDocuments: 'Ingen presentasjoner ennå',
  noDocumentsHint: 'Lag en ny, eller åpne en .pptx fra disken eller datamaskinen.',
  document: 'Presentasjon',
  error: 'Noe gikk galt',
  licenses: 'Åpen kildekode-lisenser',
  licensesSubtitle: 'Programvaren med åpen kildekode i {app}',
  builtOn: 'Bygget på BetterOffice',
  builtOnText: 'Redigeringsprogrammet og filmotoren i {app} kommer fra BetterOffice, en kontorpakke med åpen kildekode for nettet fra The OpenOOXML Project, lisensiert under Apache License 2.0.',
  components: 'Komponenter og lisenser',
  componentsHint: 'Hver komponent med åpen kildekode i denne appen, med lisens og full lisenstekst.',
  licensesFooter: 'Bygget på BetterOffice, åpen kildekode under Apache-2.0.',
  search: 'Søk i presentasjoner',
  noMatches: 'Ingen presentasjoner passer',
  start: 'Start en ny presentasjon',
  blank: 'Tom presentasjon',
  blankHint: 'Bare et tittellysbilde',
  recent: 'Sist endret',
  place: 'Plassering',
  myFiles: 'Mine filer',
  createdBy: 'Opprettet av',
}

const LOCALES: Record<string, Strings> = { en, de, nb, pl }

export function stringsFor(locale: string): Strings {
  const lang = locale.toLowerCase().split(/[-_]/)[0] ?? 'en'
  return LOCALES[lang === 'no' || lang === 'nn' ? 'nb' : lang] ?? en
}

/** A page title for `mountApp` in the other languages (`titles`). */
export function titles(key: keyof Strings): Record<string, string> {
  return { de: String(de[key]), pl: String(pl[key]), nb: String(nb[key]) }
}

export function useStrings(): Strings {
  return stringsFor(useShellContext().locale)
}

export function errorText(err: unknown, t: Strings): string {
  return err instanceof Error && err.message ? err.message : t.error
}

export function sizeText(bytes: number, locale: string): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  return kb < 1024 ? `${Math.round(kb).toLocaleString(locale)} KB` : `${(kb / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`
}

/** When a file changed, as a phone's file list says it: the time today, the day this year, else the date. */
export function whenText(iso: string, locale: string, now = new Date()): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  if (at.toDateString() === now.toDateString()) return at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (at.getFullYear() === now.getFullYear()) return at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return at.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** What a new file starts from: its name in the gallery, a line about it, and the input of the create action. */
export type Template = { id: string; name: string; hint: string; input: Record<string, string> }

const TEMPLATES: Record<string, Template[]> = {
  en: [
    { id: 'project', name: 'Project presentation', hint: 'Goal, plan, team and next steps', input: { title: 'Project presentation', subtitle: 'What we want to achieve', outline: '# Goal\n- \n# Plan\n- \n# Team\n- \n# Next steps\n- ' } },
    { id: 'update', name: 'Team update', hint: 'Done, in progress, blockers, next week', input: { title: 'Team update', subtitle: 'Where we stand', outline: '# Done\n- \n# In progress\n- \n# Blockers\n- \n# Next week\n- ' } },
  ],
  de: [
    { id: 'project', name: 'Projektvorstellung', hint: 'Ziel, Plan, Team und nächste Schritte', input: { title: 'Projektvorstellung', subtitle: 'Was wir erreichen wollen', outline: '# Ziel\n- \n# Plan\n- \n# Team\n- \n# Nächste Schritte\n- ' } },
    { id: 'update', name: 'Team-Update', hint: 'Erledigt, in Arbeit, Hindernisse, nächste Woche', input: { title: 'Team-Update', subtitle: 'Wo wir stehen', outline: '# Erledigt\n- \n# In Arbeit\n- \n# Hindernisse\n- \n# Nächste Woche\n- ' } },
  ],
  pl: [
    { id: 'project', name: 'Prezentacja projektu', hint: 'Cel, plan, zespół i kolejne kroki', input: { title: 'Prezentacja projektu', subtitle: 'Co chcemy osiągnąć', outline: '# Cel\n- \n# Plan\n- \n# Zespół\n- \n# Kolejne kroki\n- ' } },
    { id: 'update', name: 'Aktualizacja zespołu', hint: 'Zrobione, w toku, przeszkody, następny tydzień', input: { title: 'Aktualizacja zespołu', subtitle: 'Gdzie jesteśmy', outline: '# Zrobione\n- \n# W toku\n- \n# Przeszkody\n- \n# Następny tydzień\n- ' } },
  ],
  nb: [
    { id: 'project', name: 'Prosjektpresentasjon', hint: 'Mål, plan, team og neste steg', input: { title: 'Prosjektpresentasjon', subtitle: 'Hva vi vil oppnå', outline: '# Mål\n- \n# Plan\n- \n# Team\n- \n# Neste steg\n- ' } },
    { id: 'update', name: 'Teamoppdatering', hint: 'Ferdig, pågår, hindringer, neste uke', input: { title: 'Teamoppdatering', subtitle: 'Hvor vi står', outline: '# Ferdig\n- \n# Pågår\n- \n# Hindringer\n- \n# Neste uke\n- ' } },
  ],
}

export function useTemplates(): Template[] {
  const lang = useShellContext().locale.toLowerCase().split(/[-_]/)[0] ?? 'en'
  return TEMPLATES[lang === 'no' || lang === 'nn' ? 'nb' : lang] ?? TEMPLATES.en!
}
