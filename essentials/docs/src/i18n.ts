import { useShellContext } from '@openbase/app-sdk/ui'

const en = {
  app: 'OpenDocs',
  subtitle: 'Word documents in your drive',
  newDocument: 'New document',
  open: 'Open from drive',
  openTitle: 'Open a Word document',
  untitled: 'Untitled document',
  name: 'Name',
  updated: 'Changed',
  size: 'Size',
  rename: 'Rename',
  renamed: 'Renamed',
  cancel: 'Cancel',
  noDocuments: 'No Word documents yet',
  noDocumentsHint: 'Create one, or open a .docx from your drive or your computer.',
  document: 'Document',
  error: 'Something went wrong',
  licenses: 'Open-source licenses',
  licensesSubtitle: 'The open-source software inside {app}',
  builtOn: 'Built on BetterOffice',
  builtOnText: 'The editor and the file engine of {app} come from BetterOffice, an open-source office suite for the web by The OpenOOXML Project, licensed under the Apache License 2.0.',
  components: 'Components and licenses',
  componentsHint: 'Every open-source component this app ships, with its license and the full license text.',
  licensesFooter: 'Built on BetterOffice, open source under Apache-2.0.',
  search: 'Search documents',
  noMatches: 'No document matches',
  start: 'Start a new document',
  blank: 'Blank document',
  blankHint: 'An empty page',
  recent: 'Recent documents',
  place: 'Location',
  myFiles: 'My files',
  createdBy: 'Created by',
}

export type Strings = typeof en

const de: Strings = {
  app: 'OpenDocs',
  subtitle: 'Word-Dokumente in deinem Drive',
  newDocument: 'Neues Dokument',
  open: 'Aus Drive öffnen',
  openTitle: 'Word-Dokument öffnen',
  untitled: 'Unbenanntes Dokument',
  name: 'Name',
  updated: 'Geändert',
  size: 'Größe',
  rename: 'Umbenennen',
  renamed: 'Umbenannt',
  cancel: 'Abbrechen',
  noDocuments: 'Noch keine Word-Dokumente',
  noDocumentsHint: 'Leg eines an oder öffne eine .docx aus deinem Drive oder von deinem Computer.',
  document: 'Dokument',
  error: 'Etwas ist schiefgelaufen',
  licenses: 'Open-Source-Lizenzen',
  licensesSubtitle: 'Die Open-Source-Software in {app}',
  builtOn: 'Basiert auf BetterOffice',
  builtOnText: 'Der Editor und die Datei-Engine von {app} stammen aus BetterOffice, einer Open-Source-Office-Suite für das Web von The OpenOOXML Project, lizenziert unter der Apache License 2.0.',
  components: 'Komponenten und Lizenzen',
  componentsHint: 'Jede Open-Source-Komponente dieser App mit ihrer Lizenz und dem vollständigen Lizenztext.',
  licensesFooter: 'Basiert auf BetterOffice, Open Source unter Apache-2.0.',
  search: 'Dokumente durchsuchen',
  noMatches: 'Kein Dokument passt',
  start: 'Neues Dokument beginnen',
  blank: 'Leeres Dokument',
  blankHint: 'Eine leere Seite',
  recent: 'Zuletzt geändert',
  place: 'Ort',
  myFiles: 'Meine Dateien',
  createdBy: 'Erstellt von',
}

const pl: Strings = {
  app: 'OpenDocs',
  subtitle: 'Dokumenty Word na Twoim dysku',
  newDocument: 'Nowy dokument',
  open: 'Otwórz z dysku',
  openTitle: 'Otwórz dokument Word',
  untitled: 'Dokument bez tytułu',
  name: 'Nazwa',
  updated: 'Zmieniono',
  size: 'Rozmiar',
  rename: 'Zmień nazwę',
  renamed: 'Zmieniono nazwę',
  cancel: 'Anuluj',
  noDocuments: 'Brak dokumentów Word',
  noDocumentsHint: 'Utwórz nowy albo otwórz plik .docx z dysku lub komputera.',
  document: 'Dokument',
  error: 'Coś poszło nie tak',
  licenses: 'Licencje open source',
  licensesSubtitle: 'Oprogramowanie open source w {app}',
  builtOn: 'Oparte na BetterOffice',
  builtOnText: 'Edytor i silnik plików {app} pochodzą z BetterOffice, pakietu biurowego open source dla przeglądarki od The OpenOOXML Project, na licencji Apache License 2.0.',
  components: 'Komponenty i licencje',
  componentsHint: 'Każdy komponent open source tej aplikacji z licencją i pełnym tekstem licencji.',
  licensesFooter: 'Oparte na BetterOffice, open source na licencji Apache-2.0.',
  search: 'Szukaj dokumentów',
  noMatches: 'Żaden dokument nie pasuje',
  start: 'Utwórz nowy dokument',
  blank: 'Pusty dokument',
  blankHint: 'Pusta strona',
  recent: 'Ostatnio zmieniane',
  place: 'Lokalizacja',
  myFiles: 'Moje pliki',
  createdBy: 'Utworzył(a)',
}

const nb: Strings = {
  app: 'OpenDocs',
  subtitle: 'Word-dokumenter i disken din',
  newDocument: 'Nytt dokument',
  open: 'Åpne fra disken',
  openTitle: 'Åpne et Word-dokument',
  untitled: 'Dokument uten navn',
  name: 'Navn',
  updated: 'Endret',
  size: 'Størrelse',
  rename: 'Gi nytt navn',
  renamed: 'Nytt navn lagret',
  cancel: 'Avbryt',
  noDocuments: 'Ingen Word-dokumenter ennå',
  noDocumentsHint: 'Lag et nytt, eller åpne en .docx fra disken eller datamaskinen.',
  document: 'Dokument',
  error: 'Noe gikk galt',
  licenses: 'Åpen kildekode-lisenser',
  licensesSubtitle: 'Programvaren med åpen kildekode i {app}',
  builtOn: 'Bygget på BetterOffice',
  builtOnText: 'Redigeringsprogrammet og filmotoren i {app} kommer fra BetterOffice, en kontorpakke med åpen kildekode for nettet fra The OpenOOXML Project, lisensiert under Apache License 2.0.',
  components: 'Komponenter og lisenser',
  componentsHint: 'Hver komponent med åpen kildekode i denne appen, med lisens og full lisenstekst.',
  licensesFooter: 'Bygget på BetterOffice, åpen kildekode under Apache-2.0.',
  search: 'Søk i dokumenter',
  noMatches: 'Ingen dokumenter passer',
  start: 'Start et nytt dokument',
  blank: 'Tomt dokument',
  blankHint: 'En tom side',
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
    { id: 'meeting', name: 'Meeting notes', hint: 'Attendees, agenda, decisions, next steps', input: { title: 'Meeting notes', content: '# Attendees\n\n- \n\n# Agenda\n\n1. \n\n# Decisions\n\n- \n\n# Next steps\n\n- Who does what by when' } },
    { id: 'proposal', name: 'Project proposal', hint: 'Goal, scope, plan and budget', input: { title: 'Project proposal', content: '# Goal\n\nWhat the project achieves, and for whom.\n\n# Scope\n\n- \n\n# Plan\n\n1. \n\n# Budget\n\n- ' } },
  ],
  de: [
    { id: 'meeting', name: 'Besprechungsnotizen', hint: 'Teilnehmende, Agenda, Beschlüsse, nächste Schritte', input: { title: 'Besprechungsnotizen', content: '# Teilnehmende\n\n- \n\n# Agenda\n\n1. \n\n# Beschlüsse\n\n- \n\n# Nächste Schritte\n\n- Wer macht was bis wann' } },
    { id: 'proposal', name: 'Projektvorschlag', hint: 'Ziel, Umfang, Plan und Budget', input: { title: 'Projektvorschlag', content: '# Ziel\n\nWas das Projekt erreicht, und für wen.\n\n# Umfang\n\n- \n\n# Plan\n\n1. \n\n# Budget\n\n- ' } },
  ],
  pl: [
    { id: 'meeting', name: 'Notatki ze spotkania', hint: 'Uczestnicy, agenda, decyzje, kolejne kroki', input: { title: 'Notatki ze spotkania', content: '# Uczestnicy\n\n- \n\n# Agenda\n\n1. \n\n# Decyzje\n\n- \n\n# Kolejne kroki\n\n- Kto co robi i do kiedy' } },
    { id: 'proposal', name: 'Propozycja projektu', hint: 'Cel, zakres, plan i budżet', input: { title: 'Propozycja projektu', content: '# Cel\n\nCo projekt osiąga i dla kogo.\n\n# Zakres\n\n- \n\n# Plan\n\n1. \n\n# Budżet\n\n- ' } },
  ],
  nb: [
    { id: 'meeting', name: 'Møtenotater', hint: 'Deltakere, agenda, vedtak, neste steg', input: { title: 'Møtenotater', content: '# Deltakere\n\n- \n\n# Agenda\n\n1. \n\n# Vedtak\n\n- \n\n# Neste steg\n\n- Hvem gjør hva innen når' } },
    { id: 'proposal', name: 'Prosjektforslag', hint: 'Mål, omfang, plan og budsjett', input: { title: 'Prosjektforslag', content: '# Mål\n\nHva prosjektet oppnår, og for hvem.\n\n# Omfang\n\n- \n\n# Plan\n\n1. \n\n# Budsjett\n\n- ' } },
  ],
}

export function useTemplates(): Template[] {
  const lang = useShellContext().locale.toLowerCase().split(/[-_]/)[0] ?? 'en'
  return TEMPLATES[lang === 'no' || lang === 'nn' ? 'nb' : lang] ?? TEMPLATES.en!
}
