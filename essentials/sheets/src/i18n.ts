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
