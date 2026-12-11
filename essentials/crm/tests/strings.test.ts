import { checkSource, checkTranslation } from '@openbase/app-sdk'
import { describe, expect, it } from 'vitest'
import { strings } from '../shared/strings'

const PLATFORM_LANGUAGES = ['en', 'de', 'pl', 'nb']

describe('languages', () => {
  it('ships every platform language, each a complete translation of English', () => {
    expect([...strings.languages].sort()).toEqual([...PLATFORM_LANGUAGES].sort())
    const en = strings.table('en')!
    expect(checkSource(en)).toEqual([])
    for (const language of PLATFORM_LANGUAGES) expect(checkTranslation(en, strings.table(language)!, language), language).toEqual([])
  })

  it('page titles carry the other languages and counts pick the right plural', () => {
    expect(strings.byLanguage('myTasks')).toMatchObject({ en: 'My tasks', de: 'Meine Aufgaben', pl: 'Moje zadania', nb: 'Mine oppgaver' })
    expect(strings.for('pl')('peopleCount', { count: 3 })).toBe('3 osoby')
    expect(strings.for('pl')('peopleCount', { count: 5 })).toBe('5 osób')
    expect(strings.for('en')('organizationsCount', { count: 1 })).toBe('1 organization')
  })
})
