import { describe, expect, it } from 'vitest'
import { textFor } from '../src/i18n'

describe('filling in a text', () => {
  it('puts names in as they are written, once', () => {
    expect(textFor('en')('actSet', { what: 'title {to}', to: '$& done $$' })).toBe('set title {to} to $& done $$')
  })

  it('leaves a name that was not given as it is written', () => {
    expect(textFor('en')('actSet', { what: 'status' })).toBe('set status to {to}')
  })

  it('gives the text as it is when there is nothing to fill in', () => {
    expect(textFor('en')('actSet')).toBe('set {what} to {to}')
  })
})
