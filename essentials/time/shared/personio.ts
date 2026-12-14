/**
 * What HR Time knows of Personio's exports, in one place so a real export corrects it
 * (docs/designs/hr-bundle/personio-migration.md). Column names in German and English.
 */
export const PERSONIO_COLUMNS = {
  person: ['E-Mail', 'Email', 'Mitarbeiter', 'Employee', 'Personalnummer', 'Employee ID'],
  hours: ['Überstundenkonto', 'Überstunden (bestätigt)', 'Overtime (confirmed)', 'Überstundensaldo', 'Overtime balance', 'Überstunden', 'Overtime', 'Saldo', 'Balance'],
  date: ['Stichtag', 'Date', 'Datum', 'Bis', 'Until', 'End date', 'Enddatum'],
} as const
