import { describe, expect, it } from 'vitest'
import { CONTRACTS } from '../contract'
import { bandFor, bandPosition, componentYearly, dueDayOf, monthlyBaseOf, percentOf, RECURRENCES } from '../shared/pay'
import { as, day, hire, hr, people, personOf, settle, unique, week, type Hired } from './helpers'

type Money = { amount: string; currency: string }
type Entry = { id: string; validFrom: string; validTo: string | null; amount: Money; interval: string; paymentsPerYear: number | null; reason: string | null }
type Component = { id: string; kind: string; recurrence: string; validFrom: string; validTo: string | null; amount: Money }
type EmploymentPay = {
  id: string
  canEdit: boolean
  currency: string
  current: (Entry & { yearly: Money | null }) | null
  entries: (Entry & { yearly: Money | null; changePercent: number | null })[]
  recurring: Component[]
  oneTime: Component[]
  recurringYearly: Money | null
  band?: { min: Money; max: Money } | null
}
type PersonPay = { self: boolean; employments: EmploymentPay[] }
type Overview = { payVisible: boolean; payChanges: { date: string; percent: number | null; reason: string | null }[] }

const eur = (amount: string): Money => ({ amount, currency: 'EUR' })
const payOf = (employee: string, client = hr) => client.action<PersonPay>('personPay', { employee })
const member = as('member')
const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

describe('pay', () => {
  it('[S122] base pay is dated: the first entry is the hire, a raise closes it, the same day is corrected and a second one ahead refused', async () => {
    const made = await hire({ firstName: 'Grete', lastName: unique('Gehalt'), startDate: day(-200) })
    const first = await hr.action<Entry>('setPay', { employment: made.id, validFrom: day(-200), amount: eur('4000'), interval: 'month', paymentsPerYear: 13 })
    expect(first).toMatchObject({ amount: eur('4000.00'), interval: 'month', paymentsPerYear: 13, reason: 'hire' })
    expect(first.validTo ?? null).toBeNull()
    const raise = await hr.action<Entry>('setPay', { employment: made.id, validFrom: day(-20), amount: eur('4200'), interval: 'month', paymentsPerYear: 13, reason: 'raise' })
    expect((await hr.collection('payEntries').get(first.id))?.validTo).toBe(day(-21))
    const corrected = await hr.action<Entry>('setPay', { employment: made.id, validFrom: day(-20), amount: eur('4260'), interval: 'month', paymentsPerYear: 13 })
    expect(corrected).toMatchObject({ id: raise.id, amount: eur('4260.00'), reason: 'raise' })

    const pay = (await payOf(made.employee)).employments[0]!
    expect(pay.current).toMatchObject({ amount: eur('4260.00'), yearly: eur('55380.00') })
    expect(pay.entries.map((e) => [e.validFrom, e.changePercent])).toEqual([
      [day(-20), 6.5],
      [day(-200), null],
    ])

    const planned = await hr.action<Entry>('setPay', { employment: made.id, validFrom: day(40), amount: eur('4500'), interval: 'month', reason: 'promotion' })
    expect(planned.paymentsPerYear).toBe(12)
    await expect(hr.action('setPay', { employment: made.id, validFrom: day(40), amount: eur('4600'), interval: 'month' })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('removePay', { entry: raise.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('removePay', { entry: planned.id })
    expect((await hr.collection('payEntries').get(raise.id))?.validTo ?? null).toBeNull()
  })

  it('[S170] one change from one date moves job title and team and raises the base pay; pay alone leaves the org values as they are', async () => {
    const made = await hire({ firstName: 'Ole', lastName: unique('Ereignis'), startDate: day(-300), jobTitle: 'Junior' })
    await hr.action('setPay', { employment: made.id, validFrom: day(-300), amount: eur('3500'), interval: 'month', paymentsPerYear: 13 })
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Plattform') })
    const done = await hr.action<{ assignment: { id: string; validFrom: string; jobTitle: string; team: string }; pay: Entry }>('assign', {
      employment: made.id,
      validFrom: day(30),
      jobTitle: 'Senior',
      team: team.id,
      payAmount: eur('3900'),
      payReason: 'promotion',
    })
    expect(done.assignment).toMatchObject({ validFrom: day(30), jobTitle: 'Senior', team: team.id })
    expect(done.pay).toMatchObject({ validFrom: day(30), amount: eur('3900.00'), interval: 'month', paymentsPerYear: 13, reason: 'promotion' })
    expect((await payOf(made.employee)).employments[0]!.entries[0]).toMatchObject({ validFrom: day(30), changePercent: 11.4 })

    const before = await hr.collection('orgAssignments').list({ where: { employment: made.id } })
    const alone = await hr.action<{ assignment: unknown; pay: Entry }>('assign', { employment: made.id, validFrom: day(60), payAmount: eur('4000'), payReason: 'pay-scale' })
    expect(alone.assignment).toBeNull()
    expect(alone.pay).toMatchObject({ validFrom: day(60), amount: eur('4000.00') })
    expect((await hr.collection('orgAssignments').list({ where: { employment: made.id } })).length).toBe(before.length)
  })

  it('[S172] pay in an org change needs the pay right, a whole change and no end date', async () => {
    const made = await hire({ firstName: 'Pia', lastName: unique('Ohne'), startDate: day(-100) })
    const entity = (await hr.collection('employments').get(made.id))!.legalEntity
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Org'), people: [people.member.id], legalEntities: [entity] })
    try {
      await settle()
      await expect(member.action('assign', { employment: made.id, validFrom: day(10), jobTitle: 'X', payAmount: eur('4000') })).rejects.toMatchObject({ status: 403 })
      await member.action('assign', { employment: made.id, validFrom: day(10), jobTitle: unique('Ohne Lohn') })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
    await expect(hr.action('assign', { employment: made.id, validFrom: day(20), until: day(50), jobTitle: 'Interim', payAmount: eur('4000') })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('assign', { employment: made.id, validFrom: day(20), jobTitle: 'Y', payReason: 'raise' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('assign', { employment: made.id, validFrom: day(-200), payAmount: eur('4000') })).rejects.toMatchObject({ status: 400 })
    expect(await hr.collection('payEntries').list({ where: { employment: made.id } })).toEqual([])
  })

  it('[S123] a yearly figure for each kind of pay; the hourly wage counts the weekly hours; wrong values are refused', async () => {
    const made = await hire({ firstName: 'Hanno', lastName: unique('Stunde'), startDate: day(-100) })
    await hr.action('setWorkingTime', { employment: made.id, validFrom: day(-100), ...week(4) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-100), amount: eur('15.50'), interval: 'hour' })
    expect((await payOf(made.employee)).employments[0]!.current?.yearly).toEqual(eur('16120.00'))
    await hr.action('setPay', { employment: made.id, validFrom: day(-10), amount: { amount: '52000', currency: 'CHF' }, interval: 'year', reason: 'promotion' })
    const pay = (await payOf(made.employee)).employments[0]!
    expect(pay.current?.yearly).toEqual({ amount: '52000.00', currency: 'CHF' })
    expect(pay.entries[0]!.changePercent).toBeNull()

    await expect(hr.action('setPay', { employment: made.id, validFrom: day(-5), amount: eur('20'), interval: 'hour', paymentsPerYear: 13 })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('setPay', { employment: made.id, validFrom: day(-5), amount: eur('-1'), interval: 'month' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('setPay', { employment: made.id, validFrom: day(-150), amount: eur('3000'), interval: 'month' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S124][S134] the person reads their own pay and may not change it', async () => {
    const self = await personOf('employee')
    const start = (await hr.collection('employments').get(self.id))!.startDate
    await hr.action('setPay', { employment: self.id, validFrom: start, amount: eur('3800'), interval: 'month' })
    await hr.action('setPay', { employment: self.id, validFrom: day(-30), amount: eur('3990'), interval: 'month', reason: 'raise' })
    await settle()

    const own = await payOf(self.employee, as('employee'))
    expect(own).toMatchObject({ self: true })
    expect(own.employments[0]).toMatchObject({ canEdit: false, current: { amount: eur('3990.00') } })
    const overview = await as('employee').action<Overview>('personOverview', { employee: self.employee })
    expect(overview.payVisible).toBe(true)
    expect(overview.payChanges).toContainEqual({ date: day(-30), percent: 5, reason: 'raise' })
    await expect(as('employee').action('setPay', { employment: self.id, validFrom: day(-1), amount: eur('9999'), interval: 'month' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S124][S134] a manager neither reads nor sets the pay of a report', async () => {
    const boss = await personOf('manager')
    const report = await hireNow({ firstName: 'Rita', lastName: unique('Report'), manager: boss.employee, startDate: day(-90) })
    await hr.action('setPay', { employment: report.id, validFrom: day(-90), amount: eur('3600'), interval: 'month' })
    await settle()
    const lead = as('manager')
    expect(await lead.collection('employments').get(report.id)).not.toBeNull()
    expect(await lead.collection('payEntries').list({ where: { employment: report.id } })).toEqual([])
    await expect(payOf(report.employee, lead)).rejects.toMatchObject({ status: 403 })
    await expect(lead.action('setPay', { employment: report.id, validFrom: day(-1), amount: eur('9999'), interval: 'month' })).rejects.toMatchObject({ status: 403 })
    expect(await lead.action<Overview>('personOverview', { employee: report.employee })).toMatchObject({ payVisible: false, payChanges: [] })
  })

  it('[S124][S134] HR reads and sets pay only with the pay right', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Lohn GmbH'), currency: 'EUR' })
    const [team, made] = await Promise.all([
      hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Lohn'), people: [people.member.id], legalEntities: [entity.id] }),
      hireNow({ firstName: 'Paula', lastName: unique('Pay'), legalEntity: entity.id, startDate: day(-60) }),
    ])
    try {
      await hr.action('setPay', { employment: made.id, validFrom: day(-60), amount: eur('5000'), interval: 'month' })
      await settle()
      expect(await member.collection('employments').get(made.id)).not.toBeNull()
      expect(await member.collection('payEntries').list({ where: { employment: made.id } })).toEqual([])
      await expect(member.action('setPay', { employment: made.id, validFrom: day(-1), amount: eur('5100'), interval: 'month' })).rejects.toMatchObject({ status: 403 })

      await hr.action('saveHrTeam', { team: team.id, pay: true })
      await settle()
      expect((await member.collection('payEntries').list({ where: { employment: made.id } })).length).toBe(1)
      await member.action('setPay', { employment: made.id, validFrom: day(-1), amount: eur('5100'), interval: 'month', reason: 'raise' })
      expect((await payOf(made.employee, member)).employments[0]).toMatchObject({ canEdit: true, currency: 'EUR' })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S128] a legal entity lets the line manager or everyone above read the pay of its people, read only; off again, nobody', async () => {
    const [entity, boss] = await Promise.all([hr.action<{ id: string }>('saveLegalEntity', { name: unique('Offen GmbH'), payForManagers: 'line' }), personOf('manager')])
    const mid = await hireNow({ firstName: 'Mila', lastName: unique('Mitte'), legalEntity: entity.id, manager: boss.employee, startDate: day(-100) })
    const low = await hireNow({ firstName: 'Lars', lastName: unique('Unten'), legalEntity: entity.id, manager: mid.employee, startDate: day(-100) })
    await Promise.all([mid, low].map((e) => hr.action('setPay', { employment: e.id, validFrom: day(-100), amount: eur('4000'), interval: 'month' })))
    await settle()
    const lead = as('manager')
    expect((await payOf(mid.employee, lead)).employments[0]).toMatchObject({ canEdit: false, managersSee: 'line', current: { amount: eur('4000.00') } })
    expect((await lead.action<Overview>('personOverview', { employee: mid.employee })).payVisible).toBe(true)
    await expect(payOf(low.employee, lead)).rejects.toMatchObject({ status: 403 })
    await expect(lead.action('setPay', { employment: mid.id, validFrom: day(-1), amount: eur('9000'), interval: 'month' })).rejects.toMatchObject({ status: 403 })
    type Managers = { items: { employment: string; managers: string[] }[] }
    const managers = async () => Object.fromEntries((await hr.action<Managers>('payManagersFor', { employments: [mid.id, `employment@1:hr-core:${low.id}`] })).items.map((i) => [i.employment, i.managers]))
    expect(await managers()).toEqual({ [mid.id]: [people.manager.id], [`employment@1:hr-core:${low.id}`]: [] })

    await hr.action('saveLegalEntity', { legalEntity: entity.id, payForManagers: 'chain' })
    await settle()
    expect((await payOf(low.employee, lead)).employments[0]?.current?.amount).toEqual(eur('4000.00'))
    expect(await managers()).toEqual({ [mid.id]: [people.manager.id], [`employment@1:hr-core:${low.id}`]: [people.manager.id] })
    await hr.action('setPay', { employment: low.id, validFrom: day(-10), amount: eur('4100'), interval: 'month', reason: 'raise' })
    await settle()
    expect((await lead.collection('payEntries').list({ where: { employment: low.id } })).length).toBe(2)

    await hr.action('saveLegalEntity', { legalEntity: entity.id, payForManagers: 'none' })
    await settle()
    await expect(payOf(mid.employee, lead)).rejects.toMatchObject({ status: 403 })
    expect(await lead.collection('payEntries').list({ where: { employment: mid.id } })).toEqual([])
    expect(Object.values(await managers()).flat()).toEqual([])
  })

  it('[S180] with the whole chain, a manager above someone with two running employments reads the pay below both of them', async () => {
    const [entity, other, boss] = await Promise.all([
      hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kette GmbH'), payForManagers: 'chain' }),
      hr.action<{ id: string }>('saveLegalEntity', { name: unique('Zweit GmbH') }),
      personOf('manager'),
    ])
    const [elsewhere, mid] = await Promise.all([
      hireNow({ firstName: 'Olga', lastName: unique('Oben'), legalEntity: other.id, startDate: day(-300) }),
      hireNow({ firstName: 'Max', lastName: unique('Mitte'), legalEntity: entity.id, manager: boss.employee, startDate: day(-200) }),
    ])
    // The newer running employment reports to someone else; the older one still reports to the boss.
    const [, low] = await Promise.all([
      hireNow({ employee: mid.employee, legalEntity: other.id, manager: elsewhere.employee, startDate: day(-50) }),
      hireNow({ firstName: 'Lea', lastName: unique('Unten'), legalEntity: entity.id, manager: mid.employee, startDate: day(-100) }),
    ])
    await hr.action('setPay', { employment: low.id, validFrom: day(-100), amount: eur('3900'), interval: 'month' })
    await settle()
    expect((await payOf(low.employee, as('manager'))).employments[0]?.current?.amount).toEqual(eur('3900.00'))
  })

  it('[S125] recurring components and one-time payments: dates checked, a year of recurring ones summed, removed by HR', async () => {
    const made = await hire({ firstName: 'Bodo', lastName: unique('Bonus'), startDate: day(-300) })
    const ticket = await hr.action<Component>('savePayComponent', { employment: made.id, kind: 'benefit', name: 'Job ticket', amount: eur('49'), recurrence: 'monthly', validFrom: day(-300) })
    await hr.action('savePayComponent', { employment: made.id, kind: 'allowance', amount: eur('600'), recurrence: 'yearly', validFrom: day(-300) })
    const ended = await hr.action<Component>('savePayComponent', { employment: made.id, kind: 'allowance', amount: eur('100'), recurrence: 'monthly', validFrom: day(-300), validTo: day(-100) })
    const bonus = await hr.action<Component>('savePayComponent', { employment: made.id, kind: 'bonus', name: 'Bonus 2026', amount: eur('2500'), recurrence: 'once', validFrom: day(-5) })
    expect(bonus.validTo ?? null).toBeNull()
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'bonus', amount: eur('1'), recurrence: 'once', validFrom: day(-5), validTo: day(5) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePayComponent', { component: ticket.id, validTo: day(-400) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'bonus', amount: eur('1'), recurrence: 'once', validFrom: day(-400) })).rejects.toMatchObject({ status: 400 })

    const pay = (await payOf(made.employee)).employments[0]!
    expect(pay.recurring.map((c) => c.id).sort()).toEqual(expect.arrayContaining([ticket.id, ended.id]))
    expect(pay.oneTime.map((c) => c.id)).toEqual([bonus.id])
    expect(pay.recurringYearly).toEqual(eur('1188.00'))

    await hr.action('savePayComponent', { component: ticket.id, amount: eur('58') })
    expect((await payOf(made.employee)).employments[0]!.recurringYearly).toEqual(eur('1296.00'))
    await hr.action('removePayComponent', { component: bonus.id })
    expect((await payOf(made.employee)).employments[0]!.oneTime).toEqual([])
  })

  it('[S240] quarterly and half-yearly components count four and two times a year and are shared as pay-component@1', async () => {
    expect(CONTRACTS['pay-component@1'].fields.recurrence?.values).toEqual([...RECURRENCES])
    expect(RECURRENCES.map((recurrence) => componentYearly({ amount: eur('100'), recurrence }))).toEqual([1200, 400, 200, 100, 0])
    const made = await hire({ firstName: 'Quirin', lastName: unique('Quartal'), startDate: day(-200) })
    const quarterly = await hr.action<Component>('savePayComponent', { employment: made.id, kind: 'allowance', name: 'Shift allowance', amount: eur('300'), recurrence: 'quarterly', validFrom: day(-200) })
    await hr.action('savePayComponent', { employment: made.id, kind: 'bonus', amount: eur('600'), recurrence: 'half-yearly', validFrom: day(-200) })
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'bonus', amount: eur('1'), recurrence: 'weekly', validFrom: day(-5) })).rejects.toMatchObject({ status: 400 })
    const pay = (await payOf(made.employee)).employments[0]!
    expect(pay.recurring.map((c) => c.recurrence).sort()).toEqual(['half-yearly', 'quarterly'])
    expect(pay.recurringYearly).toEqual(eur('2400.00'))
    await hr.action('savePayComponent', { component: quarterly.id, recurrence: 'once', validFrom: day(-5) })
    expect((await payOf(made.employee)).employments[0]!.recurringYearly).toEqual(eur('1200.00'))
  })

  it('[S254] the pay page leads to the newest payslips of the payroll category, as the person and HR may read them', async () => {
    const me = await personOf('colleague')
    const start = (await hr.collection('employments').get(me.id))!.startDate
    await hr.action('setPay', { employment: me.id, validFrom: start, amount: eur('3500'), interval: 'month' })
    const categories = (await hr.action<{ categories: { id: string; system: string | null }[] }>('personnelFile', { employee: me.employee })).categories
    const of = (system: string) => categories.find((c) => c.system === system)!.id
    const add = async (category: string, title: string, date: string) => {
      const file = await hr.files.upload(new Blob([`%PDF ${unique(title)}`], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name: `${title}.pdf` })
      return (await hr.action<{ id: string }>('addDocument', { employee: me.employee, category, title, date, file, notify: false })).id
    }
    const october = await add(of('payroll'), unique('Payslip October'), '2026-10-31')
    const november = await add(of('payroll'), unique('Payslip November'), '2026-11-30')
    await add(of('contract'), unique('Contract'), '2026-11-30')
    await settle()
    type Shown = { payslips: { id: string }[] }
    const own = await as('colleague').action<Shown>('personPay', { employee: me.employee })
    expect(own.payslips.map((p) => p.id).slice(0, 2)).toEqual([november, october])
    expect((await payOf(me.employee)) as unknown as Shown).toMatchObject({ payslips: expect.arrayContaining([expect.objectContaining({ id: november })]) })
  })

  it('[S252] a holiday allowance given as a percent of base pay: its amount follows base pay, and needs base pay to count from', async () => {
    expect(monthlyBaseOf({ amount: eur('52000'), interval: 'year' })).toEqual(eur('4333.33'))
    expect(monthlyBaseOf({ amount: eur('20'), interval: 'hour' }, 40)).toEqual(eur('3466.67'))
    expect(monthlyBaseOf({ amount: eur('20'), interval: 'hour' }, null)).toBeNull()
    expect(percentOf(eur('3466.67'), 10)).toEqual(eur('346.67'))
    expect(dueDayOf({ recurrence: 'yearly', validFrom: '2026-06-01', validTo: '2026-12-31' }, '2027-03-01')).toBe('2026-12-31')
    expect(dueDayOf({ recurrence: 'yearly', validFrom: '2027-06-01' }, '2027-03-01')).toBe('2027-06-01')
    const made = await hire({ firstName: 'Ulla', lastName: unique('Urlaubsgeld'), startDate: day(-200) })
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'allowance', percent: 50, recurrence: 'yearly', validFrom: day(-200) })).rejects.toMatchObject({ status: 409 })
    await hr.action('setPay', { employment: made.id, validFrom: day(-200), amount: eur('4000'), interval: 'month' })
    const holiday = await hr.action<Component & { percent: number | null }>('savePayComponent', { employment: made.id, kind: 'allowance', name: 'Holiday allowance', percent: 50, recurrence: 'yearly', validFrom: day(-200) })
    expect(holiday).toMatchObject({ percent: 50, amount: eur('2000.00') })
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'allowance', percent: 10, amount: eur('5'), recurrence: 'yearly', validFrom: day(-200) })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePayComponent', { employment: made.id, kind: 'allowance', percent: 10.005, recurrence: 'yearly', validFrom: day(-200) })).rejects.toMatchObject({ status: 400 })
    await hr.action('setPay', { employment: made.id, validFrom: day(-10), amount: eur('4400'), interval: 'month', reason: 'raise' })
    expect(await hr.collection('payComponents').get(holiday.id)).toMatchObject({ percent: 50, amount: eur('2200.00') })
    const fixed = await hr.action<Component & { percent: number | null }>('savePayComponent', { component: holiday.id, amount: eur('2100') })
    expect(fixed.percent ?? null).toBeNull()
    expect(fixed.amount).toEqual(eur('2100.00'))
  })

  it('[S126] pay goes with a hire deleted by mistake, also when HR who deletes may not read pay', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Irrtum GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Löschen'), people: [people.member.id], legalEntities: [entity.id], personalDetails: true, deletion: true })
    try {
      const made = await hire({ firstName: 'Ira', lastName: unique('Irrtum'), legalEntity: entity.id, startDate: day(30) })
      const entry = await hr.action<Entry>('setPay', { employment: made.id, validFrom: day(30), amount: eur('3000'), interval: 'month' })
      const part = await hr.action<Component>('savePayComponent', { employment: made.id, kind: 'allowance', amount: eur('50'), recurrence: 'monthly', validFrom: day(30) })
      await settle()
      await member.action('removeHire', { employee: made.employee })
      await settle()
      expect(await hr.collection('payEntries').get(entry.id)).toBeNull()
      expect(await hr.collection('payComponents').get(part.id)).toBeNull()
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S127] reducing a former person to the small record deletes their pay', async () => {
    const old = await hire({ firstName: 'Olga', lastName: unique('Alt'), startDate: day(-2600) })
    await hr.action('setPay', { employment: old.id, validFrom: day(-2600), amount: eur('3500'), interval: 'month' })
    await hr.action('savePayComponent', { employment: old.id, kind: 'bonus', amount: eur('1000'), recurrence: 'once', validFrom: day(-2500) })
    await hr.action('endEmployment', { employment: old.id, exitDate: day(-1900), exitType: 'resignation' })
    await settle()
    await hr.action('reducePerson', { employee: old.employee })
    await settle()
    expect(await hr.collection('payEntries').list({ where: { employment: old.id } })).toEqual([])
    expect(await hr.collection('payComponents').list({ where: { employment: old.id } })).toEqual([])
    expect(await hr.collection('employments').get(old.id)).not.toBeNull()
  })
})

describe('the band in the pay form', () => {
  it('[S308] HR changing pay sees the band Compensation shares for the job and place, and where pay sits in it; nobody else gets the band', async () => {
    const ranges = [
      { job: 'j1', legalEntity: null, location: null, min: eur('40000'), max: eur('60000'), validFrom: '2025-01-01' },
      { job: 'j1', legalEntity: 'le', location: null, min: eur('45000'), max: eur('65000'), validFrom: '2025-01-01' },
      { job: 'j1', legalEntity: 'le', location: null, min: eur('50000'), max: eur('70000'), validFrom: '2027-01-01' },
      { job: 'j1', legalEntity: null, location: 'berlin', min: eur('48000'), max: eur('68000'), validFrom: '2025-01-01' },
    ]
    expect(bandFor(ranges, 'j1', { legalEntity: 'le', location: 'berlin' }, '2026-06-01')?.min).toEqual(eur('48000'))
    expect(bandFor(ranges, 'j1', { legalEntity: 'le', location: null }, '2026-06-01')?.min).toEqual(eur('45000'))
    expect(bandFor(ranges, 'j1', { legalEntity: 'other', location: null }, '2026-06-01')?.min).toEqual(eur('40000'))
    expect(bandFor(ranges, 'j2', { legalEntity: 'le', location: null }, '2026-06-01')).toBeNull()
    expect(bandPosition(eur('55000'), { min: eur('45000'), max: eur('65000') })).toBe(50)
    expect(bandPosition({ amount: '55000', currency: 'PLN' }, { min: eur('45000'), max: eur('65000') })).toBeNull()

    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const job = await hr.action<{ id: string; name: string }>('saveJobTitle', { name: unique('Band Engineer') })
    const made = await hire({ firstName: 'Bea', lastName: unique('Band'), startDate: day(-100), jobTitle: job.name })
    await hr.action('changeJob', { employment: made.id, validFrom: day(-50), job: job.id, key: `band:${made.id}` })
    await hr.action('setPay', { employment: made.id, validFrom: day(-100), amount: eur('5000'), interval: 'month', paymentsPerYear: 12 })
    await settle()
    // Compensation names HR Core's job by its contract ref; its last part is the record the employment holds.
    const holder = await fakeHolder('pay-range@1', { records: [{ job: `job@1:${crypto.randomUUID()}:${job.id}`, min: eur('50000'), max: eur('70000'), validFrom: day(-365) }] })
    const pay = (await payOf(made.employee)).employments[0]!
    expect(pay.band).toEqual({ min: eur('50000'), max: eur('70000') })
    expect(pay.current?.yearly).toEqual(eur('60000.00'))
    await holder.remove()
    expect((await payOf(made.employee)).employments[0]!.band ?? null).toBeNull()
  })
})
