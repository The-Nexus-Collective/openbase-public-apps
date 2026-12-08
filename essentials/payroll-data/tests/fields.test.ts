import { describe, expect, it } from 'vitest'
import { BANK_FIELDS, checkValues, maskIban, merge, missing, validDeSvNumber, validDeTaxId, validIban, validPlNip, validPlRegon, type FieldDef } from '../rules/fields'
import { PACKS } from '../rules/registry'

describe('field checks', () => {
  it('[S11] IBANs are checked by mod 97 and the country’s length, and shown masked in lists', () => {
    expect(validIban('DE89 3704 0044 0532 0130 00')).toBe(true)
    expect(validIban('PL61 1090 1014 0000 0712 1981 2874')).toBe(true)
    expect(validIban('DE89 3704 0044 0532 0130 01')).toBe(false)
    expect(validIban('DE89 3704 0044 0532 0130')).toBe(false)
    expect(maskIban('DE89 3704 0044 0532 0130 00')).toBe('DE•• •••• 3000')
  })

  it('[S12] German tax IDs and social security numbers, Polish NIP and REGON are checked by their check digits', () => {
    expect(validDeTaxId('86095742719')).toBe(true)
    expect(validDeTaxId('86095742718')).toBe(false)
    expect(validDeTaxId('06095742719')).toBe(false)
    expect(validDeSvNumber('65 170839 J 00 3')).toBe(true)
    expect(validDeSvNumber('65 170839 J 00 4')).toBe(false)
    expect(validPlNip('526-025-09-95')).toBe(true)
    expect(validPlNip('5260250994')).toBe(false)
    expect(validPlRegon('123456785')).toBe(true)
    expect(validPlRegon('123456786')).toBe(false)
  })

  it('[S13] values are kept in one form, unknown fields and fields the person may not touch are refused', () => {
    const de = PACKS.DE!.fields
    expect(checkValues(de.tax, { taxId: '86 095 742 719', taxClass: '4' }).values).toEqual({ taxId: '86095742719', taxClass: '4' })
    expect(checkValues(de.tax, { taxNumber: 'x' }).issues).toEqual(['taxNumber: not a field here'])
    expect(checkValues(de.insurance, { personGroup: '101' }, { self: true }).issues).toEqual(['personGroup: only HR enters it'])
    expect(checkValues(de.insurance, { personGroup: '1011' }).issues).toEqual([expect.stringContaining('3 digits')])
    expect(checkValues(de.family, { children: [{ birthDate: '2015-04-01', proofOn: '2023-08-01', name: 'Not kept' }] }).values).toEqual({ children: [{ birthDate: '2015-04-01', proofOn: '2023-08-01' }] })
  })

  it('[S14] a field shown only under a condition is dropped when the condition goes, and required fields are listed while empty', () => {
    const tax = PACKS.DE!.fields.tax
    const withFactor = merge(tax, {}, { taxClass: '4', factor: 0.9 })
    expect(withFactor).toEqual({ taxClass: '4', factor: 0.9 })
    expect(merge(tax, withFactor, { taxClass: '1' })).toEqual({ taxClass: '1' })
    expect(merge(BANK_FIELDS, { iban: 'DE89370400440532013000', bic: 'COBADEFFXXX' }, { bic: null })).toEqual({ iban: 'DE89370400440532013000' })
    const insurance: readonly FieldDef[] = PACKS.DE!.fields.insurance
    expect(missing(insurance, { insuranceKind: 'statutory' })).toEqual(['insurerName', 'personGroup', 'contributionGroup'])
    expect(missing(insurance, { insuranceKind: 'private', personGroup: '101', contributionGroup: '0110' })).toEqual([])
  })

  it('[S15] Poland keeps the ZUS title with its pension and disability digits, and family members with PESEL for ZCNA', () => {
    const pl = PACKS.PL!.fields
    expect(checkValues(pl.insurance, { zusTitle: '0110 0 0' }).values).toEqual({ zusTitle: '011000' })
    expect(checkValues(pl.insurance, { zusTitle: '011049' }).issues).toEqual([expect.stringContaining('pl-zus-title')])
    expect(checkValues(pl.family, { members: [{ relation: 'child', name: 'Ola', birthDate: '2019-02-03', nationalId: '19220312341' }] }).issues).toEqual([])
    // OPEN-245: a PESEL with a wrong check digit is refused.
    expect(checkValues(pl.family, { members: [{ relation: 'child', name: 'Ola', birthDate: '2019-02-03', nationalId: '19220312345' }] }).issues).toEqual([expect.stringContaining('check digit')])
    expect(checkValues(pl.family, { members: [{ relation: 'cousin', name: 'X', birthDate: '2019-02-03' }] }).issues).toHaveLength(1)
  })
})
