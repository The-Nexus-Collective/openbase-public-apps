import { describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { fieldKey } from '../shared/field-titles'

const OTHER_LANGUAGES = ['de', 'pl', 'nb']

describe('field names in every language (OPEN-303)', () => {
  it('names every field of every collection in each platform language', () => {
    const missing = Object.entries(app.collections).flatMap(([collection, def]) =>
      Object.entries(def.fields).flatMap(([field, f]) => (f.label ? OTHER_LANGUAGES.filter((l) => !f.titles?.[l]).map((l) => `${collection}.${field}: ${l}`) : [])),
    )
    expect(missing).toEqual([])
  })

  it('keys a name by its label in words', () => {
    expect(fieldKey('HR for this legal entity')).toBe('field.hr-for-this-legal-entity')
    expect(fieldKey('Break (minutes)')).toBe('field.break-minutes')
    expect(fieldKey('Überstunden')).toBe('field.überstunden')
  })
})
