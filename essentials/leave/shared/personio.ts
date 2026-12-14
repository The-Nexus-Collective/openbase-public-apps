/**
 * What HR Leave knows of Personio's exports of absences and balances, in one
 * place so a real export corrects it (docs/designs/hr-bundle/personio-migration.md,
 * where each name says whether it is confirmed or assumed). Column names in
 * German and English; values compared without case, accents or punctuation.
 */
/** Names of the paid vacation type in Personio accounts, as the people list's balance columns name it. */
const VACATION = ['Bezahlter Urlaub', 'Urlaub', 'Erholungsurlaub', 'Jahresurlaub', 'Paid vacation', 'Vacation']

export const PERSONIO_COLUMNS = {
  person: ['E-Mail', 'Email', 'Mitarbeiter', 'Mitarbeiter:in', 'Employee', 'Employee email', 'Personalnummer', 'Employee ID'],
  type: ['Abwesenheitsart', 'Abwesenheitstyp', 'Abwesenheitskategorie', 'Time-off type', 'Time off type', 'Absence type', 'Absence category'],
  startDate: ['Startdatum', 'Beginn', 'Von', 'Start date', 'Start', 'From'],
  endDate: ['Enddatum', 'Ende', 'Bis', 'End date', 'End', 'To'],
  halfStart: ['Halber Tag am Anfang', 'Halber Tag Start', 'Erster Tag halb', 'Half day start', 'Half day at start', 'First day half'],
  halfEnd: ['Halber Tag am Ende', 'Halber Tag Ende', 'Letzter Tag halb', 'Half day end', 'Half day at end', 'Last day half'],
  status: ['Status', 'Genehmigungsstatus', 'Approval status'],
  days: ['Tage', 'Anzahl Tage', 'Dauer', 'Days', 'Days count', 'Duration'],
  comment: ['Kommentar', 'Notiz', 'Comment', 'Note'],
  year: ['Jahr', 'Kalenderjahr', 'Year'],
  // Personio's people list keeps three columns per absence type: what is left after the planned days (empty when it
  // is 0), the balance before them ("Effektiver Kontostand") and the planned days. The vacation type's usual names.
  left: ['Verbleibend', 'Resturlaub', 'Restanspruch', 'Saldo', 'Kontostand', 'Remaining', 'Balance', 'Available', ...VACATION.map((t) => `Verbleibender Kontostand von ${t}`)],
  beforePlanned: VACATION.map((t) => `Effektiver Kontostand von ${t}`),
  planned: VACATION.map((t) => `Von ${t} geplante Tage`),
  asOf: ['Stichtag', 'Stand', 'Datum', 'As of', 'Date'],
} as const

/**
 * Personio's default absence types and the names customers often give them,
 * with the HR Leave types they become, the first one the person's country has
 * winning (a German parental leave and a Polish one are different types).
 */
export const PERSONIO_TYPES: Readonly<Record<string, readonly string[]>> = {
  urlaub: ['vacation'],
  bezahlterurlaub: ['vacation'],
  erholungsurlaub: ['vacation'],
  jahresurlaub: ['vacation'],
  vacation: ['vacation'],
  paidvacation: ['vacation'],
  paidtimeoff: ['vacation'],
  pto: ['vacation'],
  annualleave: ['vacation'],
  krankheit: ['sick'],
  krankmeldung: ['sick'],
  krank: ['sick'],
  krankheitohneau: ['sick'],
  arbeitsunfahigkeit: ['sick'],
  sick: ['sick'],
  sickleave: ['sick'],
  sickday: ['sick'],
  sickness: ['sick'],
  kindkrank: ['de.child-sick'],
  krankheitkind: ['de.child-sick'],
  kinderkrankentage: ['de.child-sick'],
  sickchild: ['de.child-sick'],
  childsick: ['de.child-sick'],
  homeoffice: ['home-office'],
  mobilesarbeiten: ['home-office'],
  remotework: ['home-office', 'pl.remote-work'],
  workfromhome: ['home-office'],
  sonderurlaub: ['special'],
  sonderurlaubbeerdigung: ['de.special-death', 'special'],
  specialleave: ['special'],
  unbezahlterurlaub: ['unpaid'],
  unpaidleave: ['unpaid'],
  unpaidvacation: ['unpaid'],
  elternzeit: ['de.parental', 'pl.parental'],
  parentalleave: ['de.parental', 'pl.parental'],
  mutterschutz: ['de.maternity', 'pl.maternity'],
  maternityleave: ['de.maternity', 'pl.maternity'],
  maternityprotection: ['de.maternity'],
  uberstundenausgleich: ['time-off-in-lieu'],
  uberstundenabbau: ['time-off-in-lieu'],
  freizeitausgleich: ['time-off-in-lieu'],
  overtimecompensation: ['time-off-in-lieu'],
  timeoffinlieu: ['time-off-in-lieu'],
  dienstreise: ['business-trip'],
  businesstrip: ['business-trip'],
  fortbildung: ['training'],
  weiterbildung: ['training'],
  training: ['training'],
  betriebsferien: ['company-leave'],
  companyholidays: ['company-leave'],
}

/** Personio's approval status of an absence: only approved ones are brought over. */
export const PERSONIO_STATUS: Readonly<Record<'approved' | 'pending' | 'rejected' | 'cancelled', readonly string[]>> = {
  approved: ['approved', 'genehmigt', 'bestatigt', 'accepted', 'confirmed', 'zatwierdzony'],
  pending: ['pending', 'requested', 'offen', 'beantragt', 'ausstehend', 'angefragt', 'waiting'],
  rejected: ['rejected', 'declined', 'abgelehnt', 'odrzucony'],
  cancelled: ['cancelled', 'canceled', 'storniert', 'zuruckgezogen', 'withdrawn', 'anulowany'],
}

/** A name as compared: lower case, without accents, spaces or punctuation (`Überstunden-Ausgleich` → `uberstundenausgleich`). */
export function folded(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '')
}

export function personioStatus(cell: string): keyof typeof PERSONIO_STATUS | null {
  const n = folded(cell)
  for (const [k, words] of Object.entries(PERSONIO_STATUS)) if (words.includes(n)) return k as keyof typeof PERSONIO_STATUS
  return null
}
