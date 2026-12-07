import { describe, expect, it } from 'vitest'
import { employeeSteps, employeeTarget, employmentSteps, employmentTarget, managerChains, ownId, placeEntry, weekdayField } from '../shared/hr'
import { addMonths, inEffect } from '../shared/dates'
import { orgTree } from '../shared/org-tree'
import { retentionOf } from '../shared/retention'
import { statutoryLeaveOf } from '../shared/hr'
import { dueReminders, earliestEnd, fixedTermExit, fixedTermWarnings, overlap, probationOutcome, yearsBetween } from '../shared/exits'
import { plNoticeEnd, plNoticeGiven } from '../shared/statement'
import { companyDayOn, companyDaysIn, fallsOn, sameCompanyDay } from '../shared/company-days'

describe('states follow the dates', () => {
  it('moves an employment from hired to active on its start and to left the day after its exit', () => {
    expect(employmentTarget({ startDate: '2026-02-01' }, '2026-01-31')).toBe('hired')
    expect(employmentTarget({ startDate: '2026-02-01' }, '2026-02-01')).toBe('active')
    expect(employmentTarget({ startDate: '2026-02-01', exitDate: '2026-06-30' }, '2026-06-30')).toBe('leaving')
    expect(employmentTarget({ startDate: '2026-02-01', exitDate: '2026-06-30' }, '2026-07-01')).toBe('left')
    expect(employmentSteps('hired', 'left')).toEqual(['start', 'leave', 'end'])
    expect(employmentSteps('left', 'active')).toEqual([])
  })

  it('derives the person from all employments; a move within the group keeps them active', () => {
    expect(employeeTarget('joining', ['hired'])).toBe('joining')
    expect(employeeTarget('joining', ['active'])).toBe('active')
    expect(employeeTarget('active', ['leaving'])).toBe('departing')
    expect(employeeTarget('active', ['leaving', 'hired'])).toBe('active')
    expect(employeeTarget('active', ['left', 'hired'])).toBe('active')
    expect(employeeTarget('departing', ['left'])).toBe('former')
    expect(employeeTarget('former', ['left', 'hired'])).toBe('joining')
    expect(employeeSteps('former', 'active')).toEqual(['rehire', 'activate'])
    expect(employeeSteps('active', 'former')).toEqual(['release'])
  })
})

describe('dated entries', () => {
  const entries = [
    { id: 'a', validFrom: '2026-01-01', validTo: '2026-03-31' },
    { id: 'b', validFrom: '2026-04-01', validTo: null },
  ]
  it('finds the entry in effect on a day', () => {
    expect(inEffect(entries, '2025-12-31')).toBeNull()
    expect(inEffect(entries, '2026-03-31')?.id).toBe('a')
    expect(inEffect(entries, '2027-01-01')?.id).toBe('b')
  })
  it('places a new entry between others and replaces one from the same day', () => {
    expect(placeEntry(entries, '2026-02-15')).toEqual({ replaces: null, before: entries[0], validTo: '2026-03-31' })
    expect(placeEntry(entries, '2026-04-01').replaces?.id).toBe('b')
    expect(placeEntry(entries, '2026-06-01')).toEqual({ replaces: null, before: entries[1], validTo: null })
  })
  it('reads Monday first', () => {
    expect(weekdayField('2026-11-23')).toBe('hoursMon')
    expect(weekdayField('2026-11-29')).toBe('hoursSun')
  })
})

describe('reporting lines', () => {
  it('collects everyone above a person, without loops or the person themself', () => {
    const people = [
      { id: 'ceo', account: 'A' },
      { id: 'lead', account: 'B' },
      { id: 'dev', account: 'C' },
      { id: 'noacc', account: null },
    ]
    const chains = managerChains(people, [
      { employee: 'dev', manager: 'lead', state: 'active' },
      { employee: 'lead', manager: 'ceo', state: 'active' },
      { employee: 'ceo', manager: 'dev', state: 'active' },
      { employee: 'noacc', manager: 'lead', state: 'left' },
    ])
    expect(chains.get('dev')).toEqual(['A', 'B'])
    expect(chains.get('ceo')).toEqual(['B', 'C'])
    expect(chains.get('noacc')).toEqual([])
  })
})

describe('naming records from contract calls', () => {
  it('takes an id as it is and the record out of a ref of a held contract', () => {
    const id = '7c1e0000-0000-4000-8000-000000000001'
    expect(ownId(id)).toBe(id)
    expect(ownId(`team@1:0e5a7000-0000-4000-8000-0000000000c1:${id}`)).toBe(id)
    expect(ownId('team@1:nonsense')).toBeNull()
    expect(ownId(null)).toBeNull()
  })
})

describe('company days', () => {
  const eve = { id: 'eve', date: '2026-12-24', workShare: 0.5, location: null, yearly: true }
  const local = { id: 'local', date: '2027-12-24', workShare: 0, location: 'MUC', yearly: false }
  const leap = { id: 'leap', date: '2028-02-29', workShare: 0, location: null, yearly: true }
  it('[S33] a yearly day falls on its date in every year from its own on', () => {
    expect(fallsOn(eve, '2025-12-24')).toBe(false)
    expect(fallsOn(eve, '2026-12-24')).toBe(true)
    expect(fallsOn(eve, '2040-12-24')).toBe(true)
    expect(fallsOn({ ...eve, yearly: false }, '2027-12-24')).toBe(false)
  })
  it('[S33] one for the location wins over one for all, and one for the date over a yearly one', () => {
    expect(companyDayOn([eve, local], '2027-12-24', 'MUC')?.id).toBe('local')
    expect(companyDayOn([eve, local], '2027-12-24', 'BER')?.id).toBe('eve')
    const allOnce = { id: 'once', date: '2028-12-24', workShare: 1, location: null, yearly: false }
    expect(companyDayOn([eve, allOnce], '2028-12-24', 'BER')?.id).toBe('once')
    const localYearly = { id: 'ly', date: '2026-12-24', workShare: 0, location: 'MUC', yearly: true }
    expect(companyDayOn([allOnce, localYearly], '2028-12-24', 'MUC')?.id).toBe('ly')
  })
  it('[S33] lists a year’s company days at a location, 29 February only in leap years', () => {
    expect(companyDaysIn([eve, local, leap], 2027, 'MUC').map((d) => [d.date, d.day.id])).toEqual([['2027-12-24', 'local']])
    expect(companyDaysIn([eve, local, leap], 2032, null).map((d) => [d.date, d.day.id])).toEqual([
      ['2032-02-29', 'leap'],
      ['2032-12-24', 'eve'],
    ])
    expect(companyDaysIn([eve], 2025, null)).toEqual([])
  })
  it('[S33] refuses a second day for the same date, or a second yearly one for the same day of the year, at the same locations', () => {
    expect(sameCompanyDay(eve, { date: '2030-12-24', workShare: 0, location: null, yearly: true })).toBe(true)
    expect(sameCompanyDay(eve, { date: '2026-12-24', workShare: 0, location: null, yearly: false })).toBe(false)
    expect(sameCompanyDay(local, { date: '2027-12-24', workShare: 1, location: 'MUC' })).toBe(true)
    expect(sameCompanyDay(local, { date: '2027-12-24', workShare: 1, location: null })).toBe(false)
  })
})

describe('exits, fixed terms and probation', () => {
  it('[S35] counts months as § 188 BGB does and finds overlapping employments', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15')
    expect(overlap({ startDate: '2026-01-01', exitDate: '2026-06-30' }, { startDate: '2026-07-01' })).toBe(false)
    expect(overlap({ startDate: '2026-01-01', exitDate: '2026-06-30' }, { startDate: '2026-06-30' })).toBe(true)
    expect(overlap({ startDate: '2026-01-01', contractEndDate: '2026-12-31' }, { startDate: '2026-12-01' })).toBe(true)
    expect(overlap({ startDate: '2026-01-01' }, { startDate: '2030-01-01' })).toBe(true)
  })

  it('[S37] an exit taken back moves a leaving employment back to active; nothing else moves back', () => {
    expect(employmentSteps('leaving', 'active')).toEqual(['stay'])
    expect(employmentSteps('left', 'active')).toEqual([])
    expect(employmentSteps('active', 'leaving')).toEqual(['leave'])
  })

  it('[S38] records the end of a fixed term two weeks ahead, unless another exit is recorded', () => {
    const e = { startDate: '2026-01-01', contractEndDate: '2026-06-30', state: 'active' }
    expect(fixedTermExit(e, '2026-06-15')).toBeNull()
    expect(fixedTermExit(e, '2026-06-16')).toEqual({ exitDate: '2026-06-30', exitType: 'fixed-term-end' })
    expect(fixedTermExit({ ...e, exitDate: '2026-05-31' }, '2026-06-16')).toBeNull()
    expect(fixedTermExit({ ...e, state: 'left' }, '2026-07-02')).toBeNull()
  })

  it('[S39] probation is passed once over without an exit inside it, and ended by an exit inside it', () => {
    const e = { startDate: '2026-01-01', probationEndDate: '2026-06-30' }
    expect(probationOutcome(e, '2026-06-30')).toBeNull()
    expect(probationOutcome(e, '2026-07-01')).toBe('passed')
    expect(probationOutcome({ ...e, exitDate: '2026-05-15' }, '2026-03-01')).toBe('ended')
    expect(probationOutcome({ ...e, exitDate: '2026-09-30' }, '2026-07-01')).toBe('passed')
    expect(probationOutcome({ startDate: '2026-01-01' }, '2026-07-01')).toBeNull()
  })

  it('[S40] warns about a fixed term without objective reason: over two years, over three extensions, an earlier employment', () => {
    const e = { id: 'e2', startDate: '2026-01-01', contractEndDate: '2027-12-31', legalEntity: 'a', contractExtensions: 0 }
    expect(fixedTermWarnings(e, [])).toEqual([])
    expect(fixedTermWarnings({ ...e, contractEndDate: '2028-01-01' }, [])).toEqual(['over-two-years'])
    expect(fixedTermWarnings({ ...e, contractExtensions: 4 }, [])).toEqual(['over-three-extensions'])
    expect(fixedTermWarnings(e, [{ id: 'e1', startDate: '2020-01-01', exitDate: '2020-12-31', legalEntity: 'a' }])).toEqual(['earlier-employment'])
    expect(fixedTermWarnings(e, [{ id: 'e1', startDate: '2020-01-01', exitDate: '2020-12-31', legalEntity: 'b' }])).toEqual([])
    expect(fixedTermWarnings({ ...e, contractEndDate: '2029-01-01', fixedTermWithReason: true }, [])).toEqual([])
    expect(fixedTermWarnings({ ...e, contractEndDate: null }, [])).toEqual([])
  })

  it('[S43] suggests the earliest end under § 622 BGB from the notice date and the length of service', () => {
    const base = { tenureFrom: '2025-06-01' }
    expect(earliestEnd({ ...base, received: '2026-03-02', by: 'employee', probationEndDate: '2026-06-30' })).toBe('2026-03-16')
    expect(earliestEnd({ ...base, received: '2026-02-14', by: 'employee' })).toBe('2026-03-15')
    expect(earliestEnd({ ...base, received: '2026-03-02', by: 'employee' })).toBe('2026-03-31')
    expect(earliestEnd({ ...base, received: '2026-03-02', by: 'employer' })).toBe('2026-03-31')
    expect(earliestEnd({ tenureFrom: '2024-01-01', received: '2026-03-02', by: 'employer' })).toBe('2026-04-30')
    expect(earliestEnd({ tenureFrom: '2024-01-01', received: '2026-03-02', by: 'employee' })).toBe('2026-03-31')
    expect(earliestEnd({ tenureFrom: '2016-01-01', received: '2026-01-31', by: 'employer' })).toBe('2026-05-31')
    expect(earliestEnd({ tenureFrom: '2000-01-01', received: '2026-01-31', by: 'employer' })).toBe('2026-08-31')
    expect(yearsBetween('2016-02-01', '2026-01-31')).toBe(9)
  })

  it('[S272] for a Polish legal entity the earliest end follows art. 30 § 2¹, 34 and 36 KP: weeks end on a Saturday, months on a month’s last day, and a threshold reached during the notice gives the longer period', () => {
    expect(plNoticeEnd('2026-03-04', 'weeks-2')).toBe('2026-03-21')
    expect(plNoticeEnd('2026-03-07', 'weeks-2')).toBe('2026-03-21')
    expect(plNoticeEnd('2026-03-08', 'week-1')).toBe('2026-03-21')
    expect(plNoticeEnd('2026-01-10', 'month-1')).toBe('2026-02-28')
    expect(plNoticeEnd('2026-01-31', 'months-3')).toBe('2026-04-30')
    expect(plNoticeEnd('2026-03-05', 'days-3')).toBe('2026-03-10')
    const e = { id: 'e', startDate: '2025-09-01' }
    expect(plNoticeGiven(e, [e], '2026-01-05')).toEqual({ period: 'weeks-2', basis: 'art. 36 § 1 KP', end: '2026-01-24' })
    expect(plNoticeGiven(e, [e], '2026-02-20')).toEqual({ period: 'month-1', basis: 'art. 36 § 1 KP', end: '2026-03-31' })
    // The exit already recorded does not cut off the threshold the notice reaches.
    expect(plNoticeGiven({ ...e, exitDate: '2026-03-07' }, [e], '2026-02-20').period).toBe('month-1')
    expect(plNoticeGiven({ id: 't', startDate: '2026-01-01', contractKind: 'trial', contractEndDate: '2026-03-31' }, [], '2026-02-02')).toEqual({ period: 'weeks-2', basis: 'art. 34 KP', end: '2026-02-21' })
  })

  it('[S41] reminds eight and two weeks before a fixed term ends and four weeks before probation ends, never both contract reminders at once', () => {
    const e = { id: 'e1', state: 'active', startDate: '2026-01-01', contractEndDate: '2026-06-30', probationEndDate: '2026-04-30' }
    const kinds = (today: string) => dueReminders(e, today).map((r) => r.kind)
    expect(kinds('2026-04-01')).toEqual([])
    expect(kinds('2026-04-02')).toEqual(['probation-4w'])
    expect(kinds('2026-05-05')).toEqual(['contract-end-8w'])
    expect(kinds('2026-06-15')).toEqual(['contract-end-8w'])
    expect(kinds('2026-06-16')).toEqual(['contract-end-2w'])
    expect(kinds('2026-07-01')).toEqual([])
    expect(dueReminders({ ...e, exitDate: '2026-05-31', exitType: 'resignation' }, '2026-05-05')).toEqual([])
    expect(dueReminders({ ...e, probationOutcome: 'passed' }, '2026-04-02')).toEqual([])
    expect(dueReminders(e, '2026-05-05')[0]?.key).toBe('contract-end-8w:e1:2026-06-30')
  })
})

describe('the org chart', () => {
  it('[S55] puts each person under their manager; someone whose manager is not visible starts a branch; a loop is cut', () => {
    const tree = orgTree([
      { id: 'ceo', name: 'Ceo', manager: null },
      { id: 'cto', name: 'Cto', manager: 'ceo', jobTitle: 'CTO' },
      { id: 'dev', name: 'Dev', manager: 'cto' },
      { id: 'far', name: 'Far', manager: 'hidden' },
      { id: 'a', name: 'A', manager: 'b' },
      { id: 'b', name: 'B', manager: 'a' },
    ])
    expect(tree.map((n) => n.id)).toEqual(['ceo', 'far', 'a'])
    expect(tree[2]?.children?.map((n) => n.id)).toEqual(['b'])
    expect(tree[0]?.children?.[0]).toMatchObject({ id: 'cto', meta: 'CTO', children: [{ id: 'dev' }] })
  })
})

describe('working time, holidays and retention', () => {
  it('[S57] the statutory leave follows the days worked a week: 24 for six, 20 for five, 16 for four', () => {
    const days = (n: number) => Object.fromEntries(['hoursMon', 'hoursTue', 'hoursWed', 'hoursThu', 'hoursFri', 'hoursSat', 'hoursSun'].map((d, i) => [d, i < n ? 8 : 0]))
    expect(statutoryLeaveOf(days(6))).toBe(24)
    expect(statutoryLeaveOf(days(5))).toBe(20)
    expect(statutoryLeaveOf(days(4))).toBe(16)
    expect(statutoryLeaveOf(days(7))).toBe(24)
    expect(statutoryLeaveOf(days(0))).toBe(0)
  })

  it('[S59] a record is kept for the retention period after the end of the exit year, the small record ten years', () => {
    expect(retentionOf('2025-06-30', '2028-12-31')).toMatchObject({ reduceFrom: '2029-01-01', deleteFrom: '2036-01-01', stage: 'keep' })
    expect(retentionOf('2025-06-30', '2029-01-01').stage).toBe('reduce')
    expect(retentionOf('2025-06-30', '2036-01-01').stage).toBe('delete')
    expect(retentionOf('2025-06-30', '2030-01-01', 5).stage).toBe('keep')
  })
})
