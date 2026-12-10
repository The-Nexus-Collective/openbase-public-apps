import { describe, expect, it, vi } from 'vitest'
import { strings } from '../shared/strings'
import { balancesCsv, monthCsv, planCsv } from '../src/export'

vi.mock('@openbase/app-sdk/ui', () => ({ notify: () => undefined, useStrings: () => ({}) }))
vi.mock('@openbase/app-sdk/react', () => ({ useMe: () => null, useReadAction: () => ({}) }))

const BOM = String.fromCharCode(0xfeff)
const lines = (text: string) => text.replace(BOM, '').trimEnd().split('\r\n')
const names = (id: string) => ({ p1: 'Jürgen Wiśniewski', p2: '@evil' })[id] ?? ''

describe('Leave’s exports', () => {
  it('[S120] the month for payroll, the balances and the plan open as tables in the reader’s language', () => {
    const de = strings.for('de')
    const month = monthCsv([{ personnelNumber: '1001', person: 'p1', category: 'sick', type: 'sick', name: null, from: '2026-10-05', to: '2026-10-07', amount: 3, unit: 'days', days: 3, certificate: 'received' }], names, de, 'de')
    expect(month.startsWith(BOM)).toBe(true)
    const [head, row] = lines(month)
    expect(head).toBe([de('personnelNumber'), de('person'), de('category'), de('type'), de('from'), de('until'), de('takes'), de('calendarDays'), de('sickNote')].join(';'))
    expect(row).toBe(`1001;Jürgen Wiśniewski;Krank;${de('type_sick' as never)};05.10.2026;07.10.2026;3 Tage;3;Eingegangen`)

    const en = strings.for('en')
    const [, balance] = lines(balancesCsv([{ personnelNumber: '1001', person: 'p1', year: 2026, part: 'statutory', granted: 20, taken: 12.5, expired: 0, left: 7.5, expiresOn: '2027-03-31', unit: 'days' }], names, en, 'en'))
    expect(balance).toBe(`1001,Jürgen Wiśniewski,2026,${en('part_statutory')},20,12.5,0,7.5,03/31/2027,${en('unit_days')}`)

    const pl = strings.for('pl')
    const [, planned] = lines(planCsv([{ person: 'p2', type: 'vacation', startDate: '2027-07-01', endDate: '2027-07-14', state: 'approved' }], names, pl, 'pl'))
    // A name a spreadsheet would run stays text.
    expect(planned).toBe(`'@evil;${pl('type_vacation' as never)};01.07.2027;14.07.2027;${pl('state_approved')}`)
  })
})
