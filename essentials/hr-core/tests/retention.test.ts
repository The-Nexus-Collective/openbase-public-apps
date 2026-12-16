import { afterEach, describe, expect, it, vi } from 'vitest'
import app from '../openbase.app'
import { employeeContract } from '../contract'
import { employeeSteps, employeeTarget } from '../shared/hr'
import { RETENTION_NOTICE_DAYS, afterPolishFile, plannedOn, polishFileYears, remindsToday, retentionAction, retentionOf } from '../shared/retention'
import { addDays, todayIn } from '../shared/dates'
import { dropErased, followRetention } from '../server/retention'
import type { Ctx } from '../server/model'
import { as, day, erased, hire, hr, settle, today, unique, week, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Rec = Record<string, unknown> & { id: string }
type Due = { employee: string; stage: string; deleteFrom?: string; plannedOn?: string | null }

describe('working time and holidays', () => {
  it('[S57] each working-time entry carries its statutory leave part', async () => {
    const made = await hire({ firstName: 'Ida', lastName: unique('Noddack'), startDate: day(-30) })
    const four = await hr.action<Rec>('setWorkingTime', { employment: made.id, validFrom: day(-30), ...week(8), hoursFri: 0 })
    expect(four).toMatchObject({ weeklyHours: 32, statutoryLeave: 16 })
  })

  it('[S58] a location can switch off a holiday of its calendar by its English name; planned hours follow, unknown holidays are refused', async () => {
    const protestant = await hr.action<Rec>('saveLocation', { name: unique('Erlangen'), country: 'DE', holidayCalendar: 'DE-BY', holidayExceptions: ['Epiphany'] })
    const catholic = await hr.action<Rec>('saveLocation', { name: unique('Passau'), country: 'DE', holidayCalendar: 'DE-BY' })
    await expect(hr.action('saveLocation', { location: catholic.id, holidayExceptions: ['Christmas Eve'] })).rejects.toMatchObject({ status: 400 })
    const [there, here] = await Promise.all([
      hireNow({ firstName: 'Emmy', lastName: unique('Klieneberger'), startDate: '2025-01-01', location: protestant.id }),
      hireNow({ firstName: 'Lotte', lastName: unique('Möller'), startDate: '2025-01-01', location: catholic.id }),
    ])
    await settle()
    for (const e of [there, here]) await hr.action('setWorkingTime', { employment: e.id, validFrom: '2025-01-01', ...week(8) })
    expect(await hr.action('plannedHours', { employment: there.id, date: '2025-01-06' })).toMatchObject({ hours: 8, reason: 'working' })
    expect(await hr.action('plannedHours', { employment: here.id, date: '2025-01-06' })).toMatchObject({ hours: 0, reason: 'holiday' })
    const list = await hr.action<{ holidays: { key: string; off: boolean }[] }>('publicHolidays', { calendar: 'DE-BY', year: 2025, location: protestant.id })
    expect(list.holidays.find((h) => h.key === 'Epiphany')?.off).toBe(true)
    expect(list.holidays.find((h) => h.key === 'Christmas Day')?.off).toBe(false)
  })

  it('[S58] a Bavarian location gets Assumption Day as a yearly closed company day, once; HR deletes it where the municipality does not keep it', async () => {
    const passau = await hr.action<Rec>('saveLocation', { name: unique('Passau'), country: 'DE', holidayCalendar: 'DE-BY' })
    const erlangen = await hr.action<Rec>('saveLocation', { name: unique('Erlangen'), country: 'DE', holidayCalendar: 'DE-BE' })
    await hr.action('saveLocation', { location: erlangen.id, holidayCalendar: 'DE-BY' })
    await hr.action('saveLocation', { location: erlangen.id, name: unique('Erlangen') })
    const assumption = async (location: string) => (await hr.collection('companyDays').list({ where: { location, yearly: true } })).filter((d) => String(d.date).endsWith('-08-15'))
    expect(await assumption(passau.id)).toHaveLength(1)
    const [own] = await assumption(erlangen.id)
    expect(own).toMatchObject({ workShare: 0, yearly: true })
    expect(await assumption(erlangen.id)).toHaveLength(1)
    await hr.action('deleteCompanyDay', { day: own!.id })
    const [there, here] = await Promise.all([
      hireNow({ firstName: 'Emmy', lastName: unique('Klieneberger'), startDate: '2025-01-01', location: erlangen.id }),
      hireNow({ firstName: 'Lotte', lastName: unique('Möller'), startDate: '2025-01-01', location: passau.id }),
    ])
    await settle()
    for (const e of [there, here]) await hr.action('setWorkingTime', { employment: e.id, validFrom: '2025-01-01', ...week(8) })
    expect(await hr.action('plannedHours', { employment: there.id, date: '2025-08-15' })).toMatchObject({ hours: 8, reason: 'working' })
    expect(await hr.action('plannedHours', { employment: here.id, date: '2025-08-15' })).toMatchObject({ hours: 0, reason: 'company-day' })
  })
})

describe('retention and deletion', () => {
  it('[S60] after the retention period HR reduces a former person to the small record, ten years on deletes them; not before', async () => {
    const [recent, mid, old] = await Promise.all([
      hireNow({ firstName: 'Jo', lastName: unique('Recent'), startDate: day(-400), exitDate: day(-10) }),
      hireNow({ firstName: 'Mia', lastName: unique('Middle'), startDate: day(-2600), workEmail: 'mia@example.com' }),
      hireNow({ firstName: 'Olga', lastName: unique('Old'), startDate: day(-5000), exitDate: day(-4500) }),
    ])
    await Promise.all([
      hr.action('savePersonalDetails', { employee: mid.employee, privatePhone: '+49 30 555', dateOfBirth: '1980-01-01' }),
      hr.action('endEmployment', { employment: mid.id, exitDate: day(-1900), exitType: 'resignation', exitReason: 'Moved', regretted: true }),
    ])
    await settle()
    await expect(hr.action('reducePerson', { employee: recent.employee })).rejects.toMatchObject({ status: 409 })

    const due = await hr.action<{ due: Due[] }>('retentionOverview', {})
    expect(due.due.find((d) => d.employee === mid.employee)?.stage).toBe('reduce')
    await expect(hr.action('deletePerson', { employee: mid.employee })).rejects.toMatchObject({ status: 409 })
    await hr.action('reducePerson', { employee: mid.employee })
    const person = await hr.collection('employees').get(mid.employee)
    expect(person).toMatchObject({ lastName: expect.any(String), reducedOn: expect.any(String) })
    expect(person?.workEmail ?? null).toBeNull()
    expect(await hr.collection('personalDetails').list({ where: { employee: mid.employee } })).toEqual([])
    const employment = await hr.collection('employments').get(mid.id)
    expect(employment).toMatchObject({ startDate: day(-2600), exitDate: day(-1900) })
    expect(employment?.exitReason ?? null).toBeNull()

    expect((await hr.action<{ due: Due[] }>('retentionOverview', {})).due.find((d) => d.employee === old.employee)?.stage).toBe('delete')
    await hr.action('deletePerson', { employee: old.employee })
    expect(await erased(old.employee)).toBe(true)
    expect(await hr.collection('employments').get(old.id)).toBeNull()
  })

  it('[S267] reducing a person raises employee@1 reduced and deleting them raises erased, so apps keeping copies erase theirs', async () => {
    expect(employeeContract.events).toMatchObject({ reduced: { when: 'enters reduced' }, erased: { when: 'enters erased' } })
    expect(employeeTarget('reduced', ['left'])).toBe('reduced')
    expect(employeeSteps('reduced', 'former')).toEqual([])
    expect(employeeSteps('reduced', 'joining')).toEqual(['rehire'])
    expect(employeeSteps('erased', 'joining')).toEqual([])
    const mid = await hire({ firstName: 'Rita', lastName: unique('Reduziert'), startDate: day(-2600), exitDate: day(-1900) })
    const reduced = await hr.action<Rec>('reducePerson', { employee: mid.employee })
    expect(reduced).toMatchObject({ state: 'reduced', reducedOn: expect.any(String) })
    expect((await hr.collection('employees').history(mid.employee)).map((h) => h.changes.transition)).toContain('reduce')
    // Reducing again changes nothing and raises nothing new.
    expect(await hr.action<Rec>('reducePerson', { employee: mid.employee })).toMatchObject({ state: 'reduced' })
    // A reduced person stays among the former ones and keeps their state when HR Core follows the employments.
    await settle()
    expect((await hr.collection('employees').get(mid.employee))?.state).toBe('reduced')
    const listed = await hr.action<{ people: { id: string }[] }>('listPeople', { includeFormer: true })
    expect(listed.people.map((p) => p.id)).toContain(mid.employee)
    expect((await hr.action<{ people: { id: string }[] }>('listPeople', {})).people.map((p) => p.id)).not.toContain(mid.employee)

    const old = await hire({ firstName: 'Eli', lastName: unique('Erased'), startDate: day(-5000), exitDate: day(-4500) })
    await hr.action('deletePerson', { employee: old.employee })
    // Kept with the name only until the next daily run, so apps may still read whom erased names (the platform passes no event for a record they cannot read).
    const left = await hr.collection('employees').get(old.employee)
    expect(left).toMatchObject({ state: 'erased', firstName: 'Eli', erasedOn: todayIn('Europe/Berlin') })
    expect(left?.workEmail ?? null).toBeNull()
    const steps = (await hr.collection('employees').history(old.employee)).map((h) => h.changes.transition)
    expect(steps).toContain('erase')
    expect(await hr.collection('employments').get(old.id)).toBeNull()
    expect((await hr.action<{ people: { id: string }[] }>('listPeople', { includeFormer: true })).people.map((p) => p.id)).not.toContain(old.employee)
    await expect(hr.action('personOverview', { employee: old.employee })).rejects.toMatchObject({ status: 404 })
    await expect(hr.action('deletePerson', { employee: old.employee })).rejects.toBeTruthy()

    // The daily run deletes it from the next day on: kept in memory, as it can run on any day.
    const rows = [{ id: 'e1', state: 'erased', erasedOn: '2031-03-01' }, { id: 'e2', state: 'reduced', erasedOn: null }]
    const ctx = {
      db: {
        collection: () => ({
          list: async (q: { where?: Record<string, unknown>; limit?: number; offset?: number } = {}) => rows.filter((r) => Object.entries(q.where ?? {}).every(([k, v]) => (r as Record<string, unknown>)[k] === v)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
          delete: async (id: string) => void rows.splice(rows.findIndex((r) => r.id === id), 1),
        }),
      },
    } as unknown as Ctx
    expect(await dropErased(ctx, () => '2031-03-01')).toBe(0)
    expect(await dropErased(ctx, () => '2031-03-02')).toBe(1)
    expect(rows.map((r) => r.id)).toEqual(['e2'])
  })

  it('[S286] OPEN-234: HR takes each step, reminded when it falls due and every Monday; only where HR lets it does HR Core take it 30 days later', () => {
    const due = (stage: 'keep' | 'reduce' | 'delete', reducedOn: string | null = null, held = false) => ({ stage, reducedOn, held })
    const none = { step: null, on: null }
    const told = { step: 'reduce' as const, on: '2030-01-01' }
    expect(RETENTION_NOTICE_DAYS).toBe(30)
    expect(retentionAction(due('keep'), none, '2030-01-01')).toBeNull()
    expect(retentionAction(due('reduce'), none, '2030-01-01')).toEqual({ kind: 'tell', step: 'reduce' })
    // By default HR takes the step, however long it waits.
    expect(retentionAction(due('reduce'), told, '2030-01-31')).toBeNull()
    expect(retentionAction(due('reduce'), told, '2038-04-01')).toBeNull()
    // Where the workspace lets HR Core take it: 30 days after HR first heard, or the first run after.
    expect(retentionAction(due('reduce'), told, '2030-01-30', true)).toBeNull()
    expect(retentionAction(due('reduce'), told, '2030-01-31', true)).toEqual({ kind: 'take', step: 'reduce' })
    expect(retentionAction(due('reduce'), told, '2038-04-01', true)).toEqual({ kind: 'take', step: 'reduce' })
    // Reduced, the next step is deletion, told anew; one due for deletion while HR heard of reducing is told again.
    expect(retentionAction(due('reduce', '2030-01-31'), none, '2031-01-01')).toBeNull()
    expect(retentionAction(due('delete', '2030-01-31'), none, '2037-01-01')).toEqual({ kind: 'tell', step: 'delete' })
    expect(retentionAction(due('delete'), told, '2037-01-01', true)).toEqual({ kind: 'tell', step: 'delete' })
    // Proceedings stop it and clear what HR was told.
    expect(retentionAction(due('keep', null, true), { step: 'delete', on: '2037-01-01' }, '2037-02-01', true)).toEqual({ kind: 'clear' })
    expect(retentionAction(due('keep', null, true), none, '2037-02-01')).toBeNull()
    // A planned day only where HR Core takes the step.
    expect(plannedOn(due('reduce'), told, false)).toBeNull()
    expect(plannedOn(due('reduce'), told, true)).toBe(addDays('2030-01-01', 30))
    expect(plannedOn(due('delete'), told, true)).toBeNull()
    // One reminder on the day steps fall due, then every Monday while any waits (2030-01-07 is a Monday).
    expect(remindsToday(1, 1, '2030-01-02')).toBe(true)
    expect(remindsToday(0, 3, '2030-01-03')).toBe(false)
    expect(remindsToday(0, 3, '2030-01-07')).toBe(true)
    expect(remindsToday(0, 0, '2030-01-07')).toBe(false)
  })

  it('[S286] OPEN-234: by default the daily run tells HR and takes nothing; only HR of the whole company lets HR Core take the steps', async () => {
    await expect(as('member').action('saveRetentionSettings', { takeSteps: true })).rejects.toBeTruthy()
    expect(await hr.collection('retentionSettings').list({})).toEqual([])
    const [mid, old] = await Promise.all([
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Tara', lastName: unique('Fristende'), startDate: day(-2600), workEmail: `tara.${Date.now()}@example.com` }),
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Otto', lastName: unique('Fristende'), startDate: day(-5000), exitDate: day(-4500) }),
    ])
    await Promise.all([
      hr.action('savePersonalDetails', { employee: mid.employee, privatePhone: '+49 30 777' }),
      hr.action('endEmployment', { employment: mid.id, exitDate: day(-1900), exitType: 'resignation' }),
    ])
    await settle()
    const fire = async () => {
      await hr.triggers.fire('daily')
      await settle()
    }
    await fire()
    for (const id of [mid.employee, old.employee]) expect(await hr.collection('employees').get(id)).toMatchObject({ state: 'former', retentionNoticeOn: todayIn('Europe/Berlin') })
    expect((await hr.collection('employees').get(mid.employee))?.retentionStep).toBe('reduce')
    expect((await hr.collection('employees').get(old.employee))?.retentionStep).toBe('delete')
    // HR hears it in one notice, not one per person.
    const waiting = (await hr.notifications.list({ limit: 100 })).items.filter((n) => n.title.includes('to be reduced or deleted'))
    expect(waiting.length).toBe(1)
    const planned = async (id: string) => (await hr.action<{ due: Due[] }>('retentionOverview', {})).due.find((d) => d.employee === id)?.plannedOn ?? null
    expect(await planned(mid.employee)).toBeNull()
    try {
      expect(await hr.action('saveRetentionSettings', { takeSteps: true })).toMatchObject({ takeSteps: true })
      expect(await planned(mid.employee)).toBe(day(30))
      // Within the 30 days nothing goes, even where HR Core takes the steps.
      await fire()
      expect((await hr.collection('employees').get(mid.employee))?.state).toBe('former')
    } finally {
      await hr.action('saveRetentionSettings', { takeSteps: false })
    }
    expect((await hr.collection('retentionSettings').list({}))[0]?.takeSteps).toBe(false)
    expect(await planned(old.employee)).toBeNull()
  }, 120_000)

  it('[S286] OPEN-234: by default HR is reminded every Monday and nothing goes; once HR lets HR Core take the steps, it reduces, later deletes, and tells HR when a kept document stops it', async () => {
    const data: Record<string, Rec[]> = {
      legalEntities: [{ id: 'l1', name: 'Lindenhof Demo', country: 'DE', createdAt: '2020-01-01' }],
      employees: [
        { id: 'p1', firstName: 'Elif', lastName: 'Manz', state: 'former', workEmail: 'elif@example.com', teamHr: ['team-hr'], managers: [] },
        { id: 'p2', firstName: 'Benedikt', lastName: 'Achilles', state: 'former', teamHr: [], managers: [] },
      ],
      employments: [
        { id: 'e1', employee: 'p1', legalEntity: 'l1', startDate: '2019-01-02', exitDate: '2026-03-31', state: 'left', exitReason: 'Moved' },
        { id: 'e2', employee: 'p2', legalEntity: 'l1', startDate: '2022-05-02', exitDate: '2026-06-30', state: 'left' },
      ],
      personalDetails: [{ id: 'd1', employee: 'p1', privatePhone: '+49 30 1' }],
      personnelDocuments: [{ id: 'doc1', employee: 'p2', category: 'c1', keep: true }],
      hrTeams: [{ id: 't1', deletion: true, people: ['team-hr'] }],
      retentionSettings: [],
    }
    const sent: { to: string[]; title: string; key: string }[] = []
    vi.useFakeTimers({ toFake: ['Date'] })
    const run = async (iso: string) => {
      vi.setSystemTime(new Date(`${iso}T12:00:00Z`))
      return followRetention(memoryCtx(data, sent), () => iso)
    }
    const person = (id: string) => data.employees!.find((p) => p.id === id)
    const reminders = () => sent.filter((n) => n.key.startsWith('retention:waiting:')).map((n) => n.key.slice('retention:waiting:'.length))
    // 2030: both may be reduced (3 years after 2026). HR hears it once, for both.
    expect(await run('2030-01-02')).toMatchObject({ told: 2, waiting: 2, reminded: true, reduced: 0 })
    expect(person('p1')).toMatchObject({ retentionStep: 'reduce', retentionNoticeOn: '2030-01-02' })
    expect(sent.find((n) => n.key === 'retention:waiting:2030-01-02')).toMatchObject({ to: ['hr-1', 'team-hr'], title: expect.stringContaining('2 former people wait') })
    // Then every Monday while the steps wait, and nothing goes by itself.
    expect(await run('2030-01-03')).toMatchObject({ told: 0, reminded: false })
    expect(await run('2030-01-07')).toMatchObject({ reminded: true })
    expect(await run('2030-03-04')).toMatchObject({ reminded: true, reduced: 0 })
    expect(reminders()).toEqual(['2030-01-02', '2030-01-07', '2030-03-04'])
    expect(person('p1')?.state).toBe('former')
    expect(data.personalDetails).toHaveLength(1)
    // HR lets HR Core take the steps: more than 30 days after HR first heard, the next run takes them.
    data.retentionSettings = [{ id: 's1', takeSteps: true }]
    expect(await run('2030-03-05')).toMatchObject({ reduced: 2, waiting: 0 })
    expect(person('p1')).toMatchObject({ state: 'reduced', reducedOn: '2030-03-05', workEmail: null, retentionStep: null })
    expect(data.personalDetails).toEqual([])
    expect(sent.some((n) => n.key === 'retention:p1:reduce:done')).toBe(true)
    // 2037: ten years after the exit year both may go, 30 days after HR heard; Benedikt's kept document stops it, and HR hears so.
    expect(await run('2037-01-01')).toMatchObject({ told: 2, reminded: true })
    expect(await run('2037-01-30')).toMatchObject({ deleted: 0 })
    expect(await run('2037-01-31')).toMatchObject({ deleted: 1, failed: 1, waiting: 1 })
    expect(person('p1')).toMatchObject({ state: 'erased', erasedOn: '2037-01-31' })
    expect(data.employments!.map((e) => e.id)).toEqual(['e2'])
    expect(person('p2')?.state).toBe('reduced')
    expect(sent.some((n) => n.key === 'retention:p2:delete:failed:2037-01-01')).toBe(true)
  })

  it('[S268] someone who is not HR with the deletion right cannot reduce or delete a person, and nothing changes', async () => {
    const old = await hire({ firstName: 'Nora', lastName: unique('Nicht'), startDate: day(-5000), exitDate: day(-4500) })
    for (const name of ['reducePerson', 'deletePerson']) {
      const refused = await as('employee').action(name, { employee: old.employee }).then(() => null, (err: { status?: number }) => err.status)
      expect([403, 404]).toContain(refused)
    }
    expect((await hr.collection('employees').get(old.employee))?.state).toBe('former')
  })

  it('[S264] a Polish file is kept 10 years after the exit year, 50 years from the exit for employments begun before 1999 or 1999–2018 without ZUS OSW and RIA, and through the collection month after that', async () => {
    expect(polishFileYears({ startDate: '1998-12-31' })).toBe(50)
    expect(polishFileYears({ startDate: '2010-05-01' })).toBe(50)
    expect(polishFileYears({ startDate: '2010-05-01', zusReported: true })).toBe(10)
    expect(polishFileYears({ startDate: '2019-01-01' })).toBe(10)
    // 50 years count from the day it ended, 10 from the end of the year; then the month to collect it (art. 94⁷ § 1 KP).
    expect(afterPolishFile({ startDate: '1998-12-31', exitDate: '2027-06-30' })).toBe('2077-07-31')
    const tenYears = afterPolishFile({ startDate: '2019-01-01', exitDate: '2020-06-30' })
    expect(tenYears).toBe('2031-02-01')
    expect(retentionOf('2020-06-30', '2026-12-04', 3, tenYears)).toMatchObject({ reduceFrom: '2031-02-01', deleteFrom: '2031-02-01', stage: 'keep' })
    expect(retentionOf('2020-06-30', '2031-01-31', 3, tenYears).stage).toBe('keep')
    expect(retentionOf('2020-06-30', '2031-02-01', 3, tenYears).stage).toBe('delete')
    expect(retentionOf('2020-06-30', '2031-01-01').stage).toBe('delete')
    const polish = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Archiwum Sp. z o.o.'), country: 'PL' })
    const [long, short] = await Promise.all([
      hireNow({ firstName: 'Jan', lastName: unique('Dawny'), legalEntity: polish.id, startDate: day(-5000), exitDate: day(-4500) }),
      hireNow({ firstName: 'Zofia', lastName: unique('Dawna'), legalEntity: polish.id, startDate: day(-5000), exitDate: day(-4500) }),
    ])
    await settle()
    await hr.action('updateEmployment', { employment: short.id, zusReported: true })
    await settle()
    const due = (await hr.action<{ due: Due[] }>('retentionOverview', {})).due
    const exitYear = Number(day(-4500).slice(0, 4))
    // The overview lists only who is due; the file kept 50 years is not.
    expect(due.find((d) => d.employee === long.employee)).toBeUndefined()
    expect(due.find((d) => d.employee === short.employee)?.deleteFrom).toBe(`${exitYear + 11}-02-01`)
    await expect(hr.action('deletePerson', { employee: long.employee })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('reducePerson', { employee: long.employee })).rejects.toMatchObject({ status: 409 })
  })
})

afterEach(() => {
  vi.useRealTimers()
})

/** The calls the retention follow-up makes, kept in memory with the app's lifecycles, so it can run on any day. */
function memoryCtx(data: Record<string, Rec[]>, sent: { to: string[]; title: string; key: string }[]): Ctx {
  const matches = (r: Rec, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => (v && typeof v === 'object' && 'in' in v ? (v as { in: unknown[] }).in.includes(r[k]) : r[k] === v))
  const collection = (name: string) => {
    const rows = (data[name] ??= [])
    const lifecycle = (app.collections as Record<string, { lifecycle?: { field: string; transitions: Record<string, { from: string[]; to: string }> } }>)[name]?.lifecycle
    return {
      list: async (q: { where?: Record<string, unknown>; limit?: number; offset?: number } = {}) => rows.filter((r) => matches(r, q.where)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
      get: async (id: string) => rows.find((r) => r.id === id) ?? null,
      update: async (id: string, patch: Record<string, unknown>) => Object.assign(rows.find((r) => r.id === id)!, patch),
      erase: async (id: string, o: { fields: string[] }) => {
        const r = rows.find((x) => x.id === id)!
        for (const f of o.fields) r[f] = null
        return r
      },
      delete: async (id: string) => {
        rows.splice(rows.findIndex((r) => r.id === id), 1)
      },
      transition: async (id: string, t: string) => {
        const r = rows.find((x) => x.id === id)!
        const def = lifecycle!.transitions[t]!
        if (!def.from.includes(r[lifecycle!.field] as string)) throw new Error(`${name}.${t} from ${String(r[lifecycle!.field])}`)
        r[lifecycle!.field] = def.to
        return r
      },
    }
  }
  return {
    db: { collection },
    customFields: { list: async () => [] },
    access: { members: async () => [{ userId: 'hr-1' }] },
    people: { list: async () => [] },
    notify: async (n: { to: string[]; title: string; key: string }) => void sent.push(n),
  } as unknown as Ctx
}
