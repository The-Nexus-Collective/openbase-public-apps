import { describe, expect, it } from 'vitest'
import { blankSigner, signerReady, toInput, withMember } from '../src/signer-draft'

describe('choosing who signs', () => {
  it('the creator takes the row that names nobody yet, and is listed once', () => {
    const rows = withMember([blankSigner()], 'me')
    expect(rows.map((s) => s.person)).toEqual(['me'])
    expect(withMember(rows, 'me')).toBe(rows)
  })

  it('the creator comes after the signers already named', () => {
    const guest = { ...blankSigner(true), name: 'Ada', address: 'ada@example.com' }
    expect(withMember([guest], 'me').map((s) => toInput(s, false))).toEqual([{ name: 'Ada', address: 'ada@example.com' }, { person: 'me' }])
  })

  it('a row switched to someone outside needs their name and address, whoever was picked before', () => {
    const row = { ...blankSigner(), person: 'me', outside: true }
    expect(signerReady(row, false)).toBe(false)
    expect(toInput({ ...row, name: ' Ada ', address: ' ada@example.com ' }, false)).toEqual({ name: 'Ada', address: 'ada@example.com' })
  })
})
