/**
 * What HR Core knows of Personio's employee export, in one place so a real
 * export corrects it (docs/designs/hr-bundle/personio-migration.md says for
 * each name whether it is confirmed or assumed). Column names in German and
 * English, as the mapping proposal compares them: without case, accents,
 * spaces or punctuation. Values are compared the same way.
 */
export const PERSONIO_COLUMNS = {
  firstName: ['Vorname (bürgerlich)', 'Vorname', 'First name'],
  lastName: ['Nachname (bürgerlich)', 'Nachname', 'Last name'],
  displayName: ['Name (bevorzugt)', 'Bevorzugter Name', 'Rufname', 'Name (preferred)', 'Preferred name'],
  workEmail: ['E-Mail', 'Email', 'E-Mail-Adresse', 'Email address'],
  personnelNumber: ['DATEV Personalnummer', 'Mitarbeiter-ID', 'Personalnummer', 'Mitarbeiternummer', 'Employee ID', 'Employee number'],
  gender: ['Geschlecht', 'Gender'],
  dateOfBirth: ['Geburtsdatum', 'Geburtstag', 'Date of birth', 'Birthday'],
  status: ['Status'],
  jobTitle: ['Position', 'Positionsbezeichnung', 'Stellenbezeichnung', 'Job title'],
  manager: ['Führungskraft', 'Vorgesetzte:r', 'Vorgesetzter', 'Vorgesetzte', 'Vorgesetzte*r', 'Supervisor'],
  team: ['Abteilung', 'Department'],
  location: ['Standort', 'Büro', 'Arbeitsplatz', 'Arbeitsort', 'Workplace', 'Office'],
  legalEntity: ['Rechtliche Einheit', 'Juristische Person', 'Subunternehmen', 'Firma', 'Legal entity', 'Subcompany', 'Company'],
  employmentType: ['Anstellungsart', 'Mitarbeitertyp', 'Anstellungsverhältnis', 'Intern/Extern', 'Employment type'],
  relationship: ['Beschäftigungsart', 'Mitarbeitergruppe', 'Employee type'],
  startDate: ['Anstelldatum', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)', 'Eintrittsdatum', 'Einstellungsdatum', 'Entry date (current employment period)', 'Hire date', 'Start date'],
  seniorityDate: ['Ersteintrittsdatum', 'Ersteintritt', 'First company entry date', 'First entry date'],
  contractEndDate: ['Vertragsende', 'Befristet bis', 'Contract ends', 'Contract end date'],
  exitDate: ['Austrittsdatum (aktueller Beschäftigungszeitraum)', 'Austrittsdatum', 'Kündigungsdatum', 'Kündigungstermin', 'Exit date (current employment period)', 'Termination date', 'Exit date'],
  probationEndDate: ['Enddatum der Probezeit', 'Ende der Probezeit', 'Probezeitende', 'Probezeit bis', 'Probation period end', 'End of probation'],
  weeklyHours: ['Wochenstunden', 'Wöchentliche Arbeitszeit', 'Wöchentliche Arbeitsstunden', 'Weekly hours', 'Weekly working hours'],
  salary: ['Festgehalt', 'Fixgehalt', 'Fix salary', 'Fixed salary'],
  salaryInterval: ['Gehaltsintervall', 'Intervall Festgehalt', 'Salary interval', 'Fix salary interval'],
  hourlyPay: ['Stundenlohn', 'Stundengehalt', 'Hourly salary', 'Hourly wage'],
  costCenter: ['Kostenstelle', 'Kostenstellen', 'Cost center', 'Cost centers', 'Cost centre'],
  privateHouseNumber: ['Hausnummer', 'House number'],
  privateCountry: ['Land (Adresse)', 'Country (address)'],
  nationality: ['Nationalität', 'Staatsangehörigkeit', 'Nationality'],
  birthCountry: ['Geburtsland', 'Country of birth'],
  birthPlace: ['Geburtsort', 'Place of birth'],
  birthName: ['Geburtsname', 'Birth name'],
  namePrefix: ['Vorsatzwort', 'Namensvorsatz', 'Name prefix'],
  nameSuffix: ['Namenszusatz', 'Name suffix'],
} as const

/**
 * Column names of a master-data spreadsheet a small company keeps by hand
 * (Excel, one row per person, often for the payroll office), beyond
 * Personio's: abbreviations such as `Std./Woche` or `Brutto mtl. (€)`, the
 * salutation for the gender and the private address. Compared as above.
 */
export const SHEET_COLUMNS = {
  startDate: ['Eintritt', 'Beginn', 'Einstellung'],
  weeklyHours: ['Std./Woche', 'Std. pro Woche', 'Stunden/Woche', 'Stunden pro Woche', 'Wochenarbeitszeit', 'Hours per week', 'Hours/week'],
  salary: ['Brutto mtl. (€)', 'Brutto mtl.', 'Brutto monatlich', 'Monatsbrutto', 'Bruttomonatsgehalt', 'Bruttogehalt', 'Brutto', 'Gehalt', 'Monthly gross', 'Gross salary', 'Salary'],
  gender: ['Anrede', 'Salutation'],
  privateAddress: ['Straße', 'Strasse', 'Straße und Hausnummer', 'Straße, Nr.', 'Street', 'Street address'],
  privateHouseNumber: ['Hausnr.', 'Haus-Nr.'],
  privatePostalCode: ['PLZ', 'Postleitzahl', 'Postal code', 'Postcode', 'ZIP', 'ZIP code'],
  privateCity: ['Ort', 'Wohnort', 'Stadt', 'City', 'Town'],
  privateCountry: ['Land', 'Country'],
} as const

/** Personio's genders, as its export writes them, and HR Core's. */
export const PERSONIO_GENDERS: Readonly<Record<string, 'female' | 'male' | 'diverse' | 'not-stated'>> = {
  female: 'female',
  weiblich: 'female',
  frau: 'female',
  w: 'female',
  f: 'female',
  male: 'male',
  mannlich: 'male',
  mann: 'male',
  m: 'male',
  // The salutation a spreadsheet keeps instead of the gender.
  herr: 'male',
  hr: 'male',
  mr: 'male',
  fr: 'female',
  mrs: 'female',
  ms: 'female',
  diverse: 'diverse',
  divers: 'diverse',
  d: 'diverse',
  x: 'diverse',
  undefined: 'not-stated',
  undefiniert: 'not-stated',
  keineangabe: 'not-stated',
  notspecified: 'not-stated',
  notstated: 'not-stated',
  unknown: 'not-stated',
}

/** Personio's employment type: internal staff are employees, external ones contractors. Other values are HR Core's own relationships. */
export const PERSONIO_EMPLOYMENT_TYPES: Readonly<Record<string, 'employee' | 'contractor'>> = {
  internal: 'employee',
  intern: 'employee',
  interne: 'employee',
  internalemployee: 'employee',
  festangestellt: 'employee',
  external: 'contractor',
  extern: 'contractor',
  externe: 'contractor',
  externalemployee: 'contractor',
  freelancer: 'contractor',
}

/** Personio's status of a person. Inactive people left; the others work here or start soon. */
export const PERSONIO_STATUSES: Readonly<Record<string, 'active' | 'inactive' | 'onboarding' | 'leave'>> = {
  active: 'active',
  aktiv: 'active',
  inactive: 'inactive',
  inaktiv: 'inactive',
  onboarding: 'onboarding',
  leave: 'leave',
  auszeit: 'leave',
  beurlaubt: 'leave',
  elternzeit: 'leave',
  mutterschutz: 'leave',
  parentalleave: 'leave',
  sabbatical: 'leave',
  ruhend: 'leave',
}

/** A status cell as compared: a note in brackets after it (`Elternzeit (10/2026)`) is left out. */
export function statusOf(cell: string): 'active' | 'inactive' | 'onboarding' | 'leave' | undefined {
  return PERSONIO_STATUSES[folded(cell.replace(/\s*\([^()]*\)\s*$/, ''))]
}

/**
 * Spellings of HR Core's relationships in Personio's German list attribute
 * "Beschäftigungsart" (Festangestellte, Werkstudierende), a list each account
 * may change, and in English exports.
 */
export const PERSONIO_RELATIONSHIPS: Readonly<Record<'employee' | 'managing-director' | 'apprentice' | 'intern' | 'working-student' | 'contractor', readonly string[]>> = {
  employee: ['Festanstellung', 'Festangestellte', 'Festangestellt', 'Festangestellter', 'Angestellte', 'Vollzeit', 'Teilzeit', 'Permanent employee', 'Full-time', 'Part-time', 'Minijob', 'Mini-Job', 'Minijobber', 'Minijobberin', 'Geringfügig beschäftigt', 'Aushilfe', 'Midijob', 'Mini job'],
  'managing-director': ['Geschäftsführer', 'Geschäftsführerin', 'Geschäftsführer:in', 'Managing director'],
  apprentice: ['Auszubildende', 'Auszubildender', 'Azubi', 'Trainee'],
  intern: ['Praktikant', 'Praktikantin', 'Praktikant:in', 'Praktikant:innen', 'Praktikanten'],
  'working-student': ['Werkstudenten', 'Werkstudierende', 'Werkstudent', 'Werkstudentin', 'Werkstudent:in', 'Student employee'],
  contractor: ['Freelancer', 'Freie Mitarbeiter', 'Freier Mitarbeiter', 'Externe', 'External'],
}

/** Personio's salary interval. */
export const PERSONIO_INTERVALS: Readonly<Record<string, 'month' | 'year' | 'hour'>> = {
  monthly: 'month',
  monatlich: 'month',
  month: 'month',
  monat: 'month',
  yearly: 'year',
  annually: 'year',
  annual: 'year',
  jahrlich: 'year',
  year: 'year',
  jahr: 'year',
  hourly: 'hour',
  stundlich: 'hour',
  hour: 'hour',
  stunde: 'hour',
}

/** A value as compared: lower case, without accents, spaces or punctuation (`Männlich` → `mannlich`). */
export function folded(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '')
}
