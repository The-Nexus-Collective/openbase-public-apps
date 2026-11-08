import { useShellContext } from '@openbase/app-sdk/ui'

const en = {
  app: 'OpenSheets',
  subtitle: 'Excel spreadsheets in your drive',
  newDocument: 'New spreadsheet',
  open: 'Open from drive',
  openTitle: 'Open a spreadsheet',
  untitled: 'Untitled spreadsheet',
  name: 'Name',
  updated: 'Changed',
  size: 'Size',
  rename: 'Rename',
  renamed: 'Renamed',
  cancel: 'Cancel',
  noDocuments: 'No spreadsheets yet',
  noDocumentsHint: 'Create one, or open an .xlsx from your drive or your computer.',
  document: 'Spreadsheet',
  error: 'Something went wrong',
  licenses: 'Open-source licenses',
  licensesSubtitle: 'The open-source software inside {app}',
  builtOn: 'Built on BetterOffice',
  builtOnText: 'The editor and the file engine of {app} come from BetterOffice, an open-source office suite for the web by The OpenOOXML Project, licensed under the Apache License 2.0.',
  components: 'Components and licenses',
  componentsHint: 'Every open-source component this app ships, with its license and the full license text.',
  licensesFooter: 'Built on BetterOffice, open source under Apache-2.0.',
  search: 'Search spreadsheets',
  noMatches: 'No spreadsheet matches',
  start: 'Start a new spreadsheet',
  blank: 'Blank spreadsheet',
  blankHint: 'An empty sheet',
  recent: 'Recent spreadsheets',
  place: 'Location',
  myFiles: 'My files',
  createdBy: 'Created by',
}

export type Strings = typeof en

const de: Strings = {
  app: 'OpenSheets',
  subtitle: 'Excel-Tabellen in deinem Drive',
  newDocument: 'Neue Tabelle',
  open: 'Aus Drive öffnen',
  openTitle: 'Tabelle öffnen',
  untitled: 'Unbenannte Tabelle',
  name: 'Name',
  updated: 'Geändert',
  size: 'Größe',
  rename: 'Umbenennen',
  renamed: 'Umbenannt',
  cancel: 'Abbrechen',
  noDocuments: 'Noch keine Tabellen',
  noDocumentsHint: 'Leg eine an oder öffne eine .xlsx aus deinem Drive oder von deinem Computer.',
  document: 'Tabelle',
  error: 'Etwas ist schiefgelaufen',
  licenses: 'Open-Source-Lizenzen',
  licensesSubtitle: 'Die Open-Source-Software in {app}',
  builtOn: 'Basiert auf BetterOffice',
  builtOnText: 'Der Editor und die Datei-Engine von {app} stammen aus BetterOffice, einer Open-Source-Office-Suite für das Web von The OpenOOXML Project, lizenziert unter der Apache License 2.0.',
  components: 'Komponenten und Lizenzen',
  componentsHint: 'Jede Open-Source-Komponente dieser App mit ihrer Lizenz und dem vollständigen Lizenztext.',
  licensesFooter: 'Basiert auf BetterOffice, Open Source unter Apache-2.0.',
  search: 'Tabellen durchsuchen',
  noMatches: 'Keine Tabelle passt',
  start: 'Neue Tabelle beginnen',
  blank: 'Leere Tabelle',
  blankHint: 'Ein leeres Blatt',
  recent: 'Zuletzt geändert',
  place: 'Ort',
  myFiles: 'Meine Dateien',
  createdBy: 'Erstellt von',
}

const pl: Strings = {
  app: 'OpenSheets',
  subtitle: 'Arkusze Excel na Twoim dysku',
  newDocument: 'Nowy arkusz',
  open: 'Otwórz z dysku',
  openTitle: 'Otwórz arkusz',
  untitled: 'Arkusz bez tytułu',
  name: 'Nazwa',
  updated: 'Zmieniono',
  size: 'Rozmiar',
  rename: 'Zmień nazwę',
  renamed: 'Zmieniono nazwę',
  cancel: 'Anuluj',
  noDocuments: 'Brak arkuszy',
  noDocumentsHint: 'Utwórz nowy albo otwórz plik .xlsx z dysku lub komputera.',
  document: 'Arkusz',
  error: 'Coś poszło nie tak',
  licenses: 'Licencje open source',
  licensesSubtitle: 'Oprogramowanie open source w {app}',
  builtOn: 'Oparte na BetterOffice',
  builtOnText: 'Edytor i silnik plików {app} pochodzą z BetterOffice, pakietu biurowego open source dla przeglądarki od The OpenOOXML Project, na licencji Apache License 2.0.',
  components: 'Komponenty i licencje',
  componentsHint: 'Każdy komponent open source tej aplikacji z licencją i pełnym tekstem licencji.',
  licensesFooter: 'Oparte na BetterOffice, open source na licencji Apache-2.0.',
  search: 'Szukaj arkuszy',
  noMatches: 'Żaden arkusz nie pasuje',
  start: 'Utwórz nowy arkusz',
  blank: 'Pusty arkusz',
  blankHint: 'Pusty arkusz',
  recent: 'Ostatnio zmieniane',
  place: 'Lokalizacja',
  myFiles: 'Moje pliki',
  createdBy: 'Utworzył(a)',
}

const nb: Strings = {
  app: 'OpenSheets',
  subtitle: 'Excel-regneark i disken din',
  newDocument: 'Nytt regneark',
  open: 'Åpne fra disken',
  openTitle: 'Åpne et regneark',
  untitled: 'Regneark uten navn',
  name: 'Navn',
  updated: 'Endret',
  size: 'Størrelse',
  rename: 'Gi nytt navn',
  renamed: 'Nytt navn lagret',
  cancel: 'Avbryt',
  noDocuments: 'Ingen regneark ennå',
  noDocumentsHint: 'Lag et nytt, eller åpne en .xlsx fra disken eller datamaskinen.',
  document: 'Regneark',
  error: 'Noe gikk galt',
  licenses: 'Åpen kildekode-lisenser',
  licensesSubtitle: 'Programvaren med åpen kildekode i {app}',
  builtOn: 'Bygget på BetterOffice',
  builtOnText: 'Redigeringsprogrammet og filmotoren i {app} kommer fra BetterOffice, en kontorpakke med åpen kildekode for nettet fra The OpenOOXML Project, lisensiert under Apache License 2.0.',
  components: 'Komponenter og lisenser',
  componentsHint: 'Hver komponent med åpen kildekode i denne appen, med lisens og full lisenstekst.',
  licensesFooter: 'Bygget på BetterOffice, åpen kildekode under Apache-2.0.',
  search: 'Søk i regneark',
  noMatches: 'Ingen regneark passer',
  start: 'Start et nytt regneark',
  blank: 'Tomt regneark',
  blankHint: 'Et tomt ark',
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
    { id: 'budget', name: 'Budget', hint: 'Planned and actual, with totals', input: { title: 'Budget', rows: 'Item\tPlanned\tActual\tDifference\nStaff\t\t\t=C2-B2\nTravel\t\t\t=C3-B3\nSoftware\t\t\t=C4-B4\nMarketing\t\t\t=C5-B5\nOther\t\t\t=C6-B6\nTotal\t=SUM(B2:B6)\t=SUM(C2:C6)\t=C7-B7' } },
    { id: 'tasks', name: 'Task list', hint: 'Tasks with owner, due date and status', input: { title: 'Task list', rows: 'Task\tOwner\tDue\tStatus\tNotes' } },
  ],
  de: [
    { id: 'budget', name: 'Budget', hint: 'Plan und Ist, mit Summen', input: { title: 'Budget', rows: 'Posten\tPlan\tIst\tDifferenz\nPersonal\t\t\t=C2-B2\nReisen\t\t\t=C3-B3\nSoftware\t\t\t=C4-B4\nMarketing\t\t\t=C5-B5\nSonstiges\t\t\t=C6-B6\nSumme\t=SUM(B2:B6)\t=SUM(C2:C6)\t=C7-B7' } },
    { id: 'tasks', name: 'Aufgabenliste', hint: 'Aufgaben mit Verantwortlichen, Termin und Status', input: { title: 'Aufgabenliste', rows: 'Aufgabe\tVerantwortlich\tFällig\tStatus\tNotizen' } },
  ],
  pl: [
    { id: 'budget', name: 'Budżet', hint: 'Plan i wykonanie, z sumami', input: { title: 'Budżet', rows: 'Pozycja\tPlan\tWykonanie\tRóżnica\nPersonel\t\t\t=C2-B2\nPodróże\t\t\t=C3-B3\nOprogramowanie\t\t\t=C4-B4\nMarketing\t\t\t=C5-B5\nInne\t\t\t=C6-B6\nSuma\t=SUM(B2:B6)\t=SUM(C2:C6)\t=C7-B7' } },
    { id: 'tasks', name: 'Lista zadań', hint: 'Zadania z osobą, terminem i statusem', input: { title: 'Lista zadań', rows: 'Zadanie\tOdpowiedzialny\tTermin\tStatus\tUwagi' } },
  ],
  nb: [
    { id: 'budget', name: 'Budsjett', hint: 'Plan og faktisk, med summer', input: { title: 'Budsjett', rows: 'Post\tPlan\tFaktisk\tDifferanse\nPersonal\t\t\t=C2-B2\nReiser\t\t\t=C3-B3\nProgramvare\t\t\t=C4-B4\nMarkedsføring\t\t\t=C5-B5\nAnnet\t\t\t=C6-B6\nSum\t=SUM(B2:B6)\t=SUM(C2:C6)\t=C7-B7' } },
    { id: 'tasks', name: 'Oppgaveliste', hint: 'Oppgaver med ansvarlig, frist og status', input: { title: 'Oppgaveliste', rows: 'Oppgave\tAnsvarlig\tFrist\tStatus\tNotater' } },
  ],
}

export function useTemplates(): Template[] {
  const lang = useShellContext().locale.toLowerCase().split(/[-_]/)[0] ?? 'en'
  return TEMPLATES[lang === 'no' || lang === 'nn' ? 'nb' : lang] ?? TEMPLATES.en!
}
