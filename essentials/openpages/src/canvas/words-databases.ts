const en = {
  turnIntoFullPageDatabase: 'Turn into full-page database',
  turnIntoInlineDatabase: 'Turn into inline database',
  duplicateInlineDatabase: 'Duplicate database',
}

export type DatabaseBlockWords = typeof en

const de: DatabaseBlockWords = {
  turnIntoFullPageDatabase: 'In ganzseitige Datenbank umwandeln',
  turnIntoInlineDatabase: 'In Inline-Datenbank umwandeln',
  duplicateInlineDatabase: 'Datenbank duplizieren',
}

const nb: DatabaseBlockWords = {
  turnIntoFullPageDatabase: 'Gjør om til helsidesdatabase',
  turnIntoInlineDatabase: 'Gjør om til innebygd database',
  duplicateInlineDatabase: 'Dupliser database',
}

const pl: DatabaseBlockWords = {
  turnIntoFullPageDatabase: 'Zamień na bazę danych na całą stronę',
  turnIntoInlineDatabase: 'Zamień na wbudowaną bazę danych',
  duplicateInlineDatabase: 'Duplikuj bazę danych',
}

const TABLE: Record<string, DatabaseBlockWords> = { en, de, nb, no: nb, pl }

export const databaseBlockWordsFor = (locale: string): DatabaseBlockWords => TABLE[locale.slice(0, 2).toLowerCase()] ?? en
export const useDatabaseBlockWords = (): DatabaseBlockWords => databaseBlockWordsFor(typeof document === 'undefined' ? 'en' : document.documentElement.lang || 'en')
