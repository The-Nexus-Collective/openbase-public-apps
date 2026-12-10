import type { ProposalArea } from './proposals'

/**
 * What approvers read in the Approvals app about a proposed change. `approval@1`
 * carries one title and one set of lines, so HR Core writes them in the
 * proposer's language. The UI's strings need the shell, so these few live
 * here, in every language HR Core speaks.
 */

export const PROPOSAL_LANGUAGES = ['en', 'de', 'pl', 'nb'] as const
export type ProposalLanguage = (typeof PROPOSAL_LANGUAGES)[number]

export function proposalLanguage(value: string | null | undefined): ProposalLanguage {
  const base = (value ?? '').toLowerCase().split(/[-_]/)[0]
  return (PROPOSAL_LANGUAGES as readonly string[]).includes(base ?? '') ? (base as ProposalLanguage) : 'en'
}

type Texts = Record<ProposalLanguage, string>

export const TITLES: Record<ProposalArea, Texts> = {
  contact: { en: '{name}: contact details', de: '{name}: Kontaktdaten', pl: '{name}: dane kontaktowe', nb: '{name}: kontaktinformasjon' },
  personalDetails: { en: '{name}: personal details', de: '{name}: persönliche Daten', pl: '{name}: dane osobowe', nb: '{name}: personopplysninger' },
  workingTime: { en: '{name}: working time from {date}', de: '{name}: Arbeitszeit ab {date}', pl: '{name}: czas pracy od {date}', nb: '{name}: arbeidstid fra {date}' },
  org: { en: '{name}: org change from {date}', de: '{name}: Organisationsänderung ab {date}', pl: '{name}: zmiana organizacyjna od {date}', nb: '{name}: organisasjonsendring fra {date}' },
}

/**
 * What HR Core asks Approvals about and what a policy step can check, named in every language, so approval admins
 * choose them by name (approval@1 describe, OPEN-267 #23).
 */
export const KIND_NAMES: Record<ProposalArea, Texts> = {
  contact: { en: 'Change of contact details', de: 'Änderung der Kontaktdaten', pl: 'Zmiana danych kontaktowych', nb: 'Endring av kontaktinformasjon' },
  personalDetails: { en: 'Change of personal details', de: 'Änderung persönlicher Daten', pl: 'Zmiana danych osobowych', nb: 'Endring av personopplysninger' },
  workingTime: { en: 'Change of working time', de: 'Änderung der Arbeitszeit', pl: 'Zmiana czasu pracy', nb: 'Endring av arbeidstid' },
  org: { en: 'Organisational change', de: 'Organisationsänderung', pl: 'Zmiana organizacyjna', nb: 'Organisasjonsendring' },
}
export const CONDITION_NAMES = {
  pay: { en: 'Pay changes', de: 'Vergütung ändert sich', pl: 'Zmienia się wynagrodzenie', nb: 'Lønnen endres' },
  payChange: { en: 'Pay change in percent', de: 'Änderung der Vergütung in Prozent', pl: 'Zmiana wynagrodzenia w procentach', nb: 'Lønnsendring i prosent' },
  yes: { en: 'Yes', de: 'Ja', pl: 'Tak', nb: 'Ja' },
  no: { en: 'No', de: 'Nein', pl: 'Nie', nb: 'Nei' },
} satisfies Record<string, Texts>

export const LABELS: Record<string, Texts> = {
  displayName: { en: 'Called', de: 'Rufname', pl: 'Używane imię', nb: 'Kalles' },
  workPhone: { en: 'Work phone', de: 'Telefon (Arbeit)', pl: 'Telefon służbowy', nb: 'Telefon (jobb)' },
  dateOfBirth: { en: 'Date of birth', de: 'Geburtsdatum', pl: 'Data urodzenia', nb: 'Fødselsdato' },
  birthName: { en: 'Birth name', de: 'Geburtsname', pl: 'Nazwisko rodowe', nb: 'Fødenavn' },
  namePrefix: { en: 'Name prefix', de: 'Namensvorsatz', pl: 'Przedrostek nazwiska', nb: 'Navneprefiks' },
  nameSuffix: { en: 'Name suffix', de: 'Namenszusatz', pl: 'Dodatek do nazwiska', nb: 'Navnetillegg' },
  birthPlace: { en: 'Place of birth', de: 'Geburtsort', pl: 'Miejsce urodzenia', nb: 'Fødested' },
  birthCountry: { en: 'Country of birth', de: 'Geburtsland', pl: 'Kraj urodzenia', nb: 'Fødeland' },
  gender: { en: 'Gender', de: 'Geschlecht', pl: 'Płeć', nb: 'Kjønn' },
  nationality: { en: 'Nationality', de: 'Staatsangehörigkeit', pl: 'Obywatelstwo', nb: 'Statsborgerskap' },
  nationalId: { en: 'National identifier', de: 'Nationale Identifikationsnummer', pl: 'Krajowy numer identyfikacyjny', nb: 'Nasjonalt identifikasjonsnummer' },
  privateAddress: { en: 'Street', de: 'Straße', pl: 'Ulica', nb: 'Gate' },
  privatePostalCode: { en: 'Postal code', de: 'Postleitzahl', pl: 'Kod pocztowy', nb: 'Postnummer' },
  privateCity: { en: 'City', de: 'Ort', pl: 'Miejscowość', nb: 'Sted' },
  privateCountry: { en: 'Country', de: 'Land', pl: 'Kraj', nb: 'Land' },
  privateEmail: { en: 'Private email', de: 'Private E-Mail', pl: 'Prywatny e-mail', nb: 'Privat e-post' },
  privatePhone: { en: 'Private phone', de: 'Private Telefonnummer', pl: 'Prywatny telefon', nb: 'Privat telefon' },
  emergencyContact: { en: 'Emergency contact', de: 'Notfallkontakt', pl: 'Kontakt w nagłych wypadkach', nb: 'Nødkontakt' },
  workPermit: { en: 'Work permit', de: 'Aufenthalts- oder Arbeitserlaubnis', pl: 'Zezwolenie na pobyt lub pracę', nb: 'Oppholds- eller arbeidstillatelse' },
  workPermitValidUntil: { en: 'Work permit valid until', de: 'Erlaubnis gültig bis', pl: 'Zezwolenie ważne do', nb: 'Tillatelsen gyldig til' },
  disability: { en: 'Disability', de: 'Schwerbehinderung', pl: 'Niepełnosprawność', nb: 'Funksjonsnedsettelse' },
  shareBirthday: { en: 'Birthday shown to colleagues', de: 'Geburtstag für Kolleg:innen sichtbar', pl: 'Urodziny widoczne dla współpracowników', nb: 'Bursdag synlig for kolleger' },
  validFrom: { en: 'From', de: 'Ab', pl: 'Od', nb: 'Fra' },
  until: { en: 'Until', de: 'Bis', pl: 'Do', nb: 'Til' },
  team: { en: 'Team', de: 'Team', pl: 'Zespół', nb: 'Team' },
  manager: { en: 'Manager', de: 'Führungskraft', pl: 'Przełożony', nb: 'Leder' },
  dottedLineManager: { en: 'Dotted-line manager', de: 'Fachliche Führungskraft', pl: 'Przełożony funkcjonalny', nb: 'Faglig leder' },
  location: { en: 'Location', de: 'Standort', pl: 'Lokalizacja', nb: 'Lokasjon' },
  workMode: { en: 'Works', de: 'Arbeitet', pl: 'Tryb pracy', nb: 'Arbeidsform' },
  jobTitle: { en: 'Job title', de: 'Stelle', pl: 'Stanowisko', nb: 'Stilling' },
  costCenter: { en: 'Cost centre', de: 'Kostenstelle', pl: 'Centrum kosztów', nb: 'Kostnadssted' },
  kind: { en: 'Kind', de: 'Art', pl: 'Rodzaj', nb: 'Type' },
  weeklyHours: { en: 'Hours a week', de: 'Stunden pro Woche', pl: 'Godziny tygodniowo', nb: 'Timer i uken' },
  hoursMon: { en: 'Monday', de: 'Montag', pl: 'Poniedziałek', nb: 'Mandag' },
  hoursTue: { en: 'Tuesday', de: 'Dienstag', pl: 'Wtorek', nb: 'Tirsdag' },
  hoursWed: { en: 'Wednesday', de: 'Mittwoch', pl: 'Środa', nb: 'Onsdag' },
  hoursThu: { en: 'Thursday', de: 'Donnerstag', pl: 'Czwartek', nb: 'Torsdag' },
  hoursFri: { en: 'Friday', de: 'Freitag', pl: 'Piątek', nb: 'Fredag' },
  hoursSat: { en: 'Saturday', de: 'Samstag', pl: 'Sobota', nb: 'Lørdag' },
  hoursSun: { en: 'Sunday', de: 'Sonntag', pl: 'Niedziela', nb: 'Søndag' },
  basePay: { en: 'Base pay', de: 'Grundgehalt', pl: 'Wynagrodzenie zasadnicze', nb: 'Grunnlønn' },
  payReason: { en: 'Reason for the pay change', de: 'Grund der Gehaltsänderung', pl: 'Powód zmiany wynagrodzenia', nb: 'Årsak til lønnsendringen' },
}

/** Base pay per interval, `{amount}` the formatted amount. */
export const PAY_PER: Record<'month' | 'year' | 'hour', Texts> = {
  month: { en: '{amount} a month', de: '{amount} im Monat', pl: '{amount} miesięcznie', nb: '{amount} i måneden' },
  year: { en: '{amount} a year', de: '{amount} im Jahr', pl: '{amount} rocznie', nb: '{amount} i året' },
  hour: { en: '{amount} an hour', de: '{amount} pro Stunde', pl: '{amount} za godzinę', nb: '{amount} i timen' },
}

export const PAY_REASON_TEXT: Record<'hire' | 'raise' | 'promotion' | 'pay-scale' | 'working-time' | 'correction' | 'other', Texts> = {
  hire: { en: 'Hire', de: 'Einstellung', pl: 'Zatrudnienie', nb: 'Ansettelse' },
  raise: { en: 'Raise', de: 'Gehaltserhöhung', pl: 'Podwyżka', nb: 'Lønnsøkning' },
  promotion: { en: 'Promotion', de: 'Beförderung', pl: 'Awans', nb: 'Forfremmelse' },
  'pay-scale': { en: 'Pay scale', de: 'Tarifanpassung', pl: 'Zmiana stawki z układu zbiorowego', nb: 'Tariffendring' },
  'working-time': { en: 'Change of working time', de: 'Änderung der Arbeitszeit', pl: 'Zmiana czasu pracy', nb: 'Endret arbeidstid' },
  correction: { en: 'Correction', de: 'Korrektur', pl: 'Korekta', nb: 'Korrigering' },
  other: { en: 'Other', de: 'Sonstiges', pl: 'Inne', nb: 'Annet' },
}

export const VALUES: Record<string, Texts> = {
  office: { en: 'At the location', de: 'Vor Ort', pl: 'Na miejscu', nb: 'På arbeidsstedet' },
  hybrid: { en: 'Hybrid', de: 'Hybrid', pl: 'Hybrydowo', nb: 'Hybrid' },
  remote: { en: 'Remote', de: 'Remote', pl: 'Zdalnie', nb: 'Fjernarbeid' },
  fixed: { en: 'Fixed hours', de: 'Feste Arbeitszeit', pl: 'Stałe godziny', nb: 'Fast arbeidstid' },
  flexible: { en: 'Flexitime', de: 'Gleitzeit', pl: 'Elastyczny czas', nb: 'Fleksitid' },
  'trust-based': { en: 'Trust-based', de: 'Vertrauensarbeitszeit', pl: 'Czas pracy oparty na zaufaniu', nb: 'Tillitsbasert arbeidstid' },
  shift: { en: 'Shifts', de: 'Schichtarbeit', pl: 'Praca zmianowa', nb: 'Skift' },
  female: { en: 'Female', de: 'Weiblich', pl: 'Kobieta', nb: 'Kvinne' },
  male: { en: 'Male', de: 'Männlich', pl: 'Mężczyzna', nb: 'Mann' },
  diverse: { en: 'Diverse', de: 'Divers', pl: 'Inna', nb: 'Annet' },
  'not-stated': { en: 'Not stated', de: 'Keine Angabe', pl: 'Nie podano', nb: 'Ikke oppgitt' },
  yes: { en: 'Yes', de: 'Ja', pl: 'Tak', nb: 'Ja' },
  no: { en: 'No', de: 'Nein', pl: 'Nie', nb: 'Nei' },
  empty: { en: '(empty)', de: '(leer)', pl: '(puste)', nb: '(tom)' },
  changed: { en: 'changed, see HR Core', de: 'geändert, siehe HR Core', pl: 'zmienione, zobacz HR Core', nb: 'endret, se HR Core' },
}

export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')
}
