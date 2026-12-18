import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { OpenBaseError, type FileRef } from '@openbase/app-sdk'
import { TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { IMPORT_LIMITS } from '@openbase/app-sdk/import'
import { IMPORT_INVITE_STEP, importInviteSlice, importInviteStep } from '../server/accounts'
import type { Rec } from '../server/model'
import { IMPORT_MESSAGES, importMessage, type ImportMessage } from '../shared/import-messages'
import { UPKEEP_MS, as, day, hr, people, settle, unique, type Hired } from './helpers'

type Run = {
  id: string
  state: string
  mapping: Record<string, number>
  counts: Record<string, number>
  missing: { lookup: string; field: string; value: string; rows: number }[]
  rows: { line: number; status: string; reason: string | null; issues: string[] }[]
  report: FileRef | null
  canUndo: boolean
}

type Client = typeof hr

async function upload(client: Client, name: string, body: string | Uint8Array, type = 'text/csv'): Promise<FileRef> {
  return client.files.upload(new Blob([typeof body === 'string' ? body : new Uint8Array(body)], { type }), { collection: 'importRuns', field: 'source', name })
}

/** Uploads a file, starts an import and runs its dry run to the end. */
async function dryRun(client: Client, target: string, name: string, body: string | Uint8Array, input: Record<string, unknown> = {}): Promise<Run> {
  const run = await client.action<Run>('importStart', { target, file: await upload(client, name, body, typeof body === 'string' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') })
  await client.action('importCheck', { run: run.id, ...input })
  await settle()
  return client.action<Run>('importStatus', { run: run.id })
}

async function runIt(client: Client, run: string, create: string[] = []): Promise<Run> {
  await client.action('importRun', { run, create })
  await settle()
  return client.action<Run>('importStatus', { run })
}

const csv = (rows: string[][]) => rows.map((r) => r.join(';')).join('\n')

// What each target may say about a row (F14 of the Personio migration): every reason comes from HR Core's strings.
const REASONS: Record<string, ImportMessage[]> = {
  every: ['importOnlyHr', 'importRight'],
  people: ['needsKey', 'needsNames', 'inactiveNoExit', 'unknownStatus', 'unclearType', 'notAnAmount', 'sharesNot100', 'birthDate', 'countryCode', 'personalRight', 'payRight', 'supervisorSeveral', 'supervisorNobody', 'personSeveral', 'emailTaken', 'numberTaken', 'nameEntity', 'onlyHrCreates', 'rehired', 'supervisorOf', 'notStarted', 'rehireStays', 'noRunningEmployment', 'deletionRightPeople', 'orgWaits'],
  teams: ['teamsOnlyHr', 'teamName'],
  locations: ['locationsOnlyHr', 'locationName'],
  orgHistory: ['unknownPerson', 'numberSeveral', 'personNotInEntity', 'personMissing', 'nameBoth', 'nameNeedsBirth', 'nameNoRight', 'nameNobody', 'severalEmployments', 'noEmployment', 'needsValidFrom', 'outsideEmployment', 'outsideEmploymentOpen', 'changePlanned', 'onlyHrCreates', 'waitsApproval', 'employmentGone', 'deletionRightEntries'],
  workingTime: ['unknownPerson', 'noEmployment', 'needsValidFrom', 'outsideEmployment', 'outsideEmploymentOpen', 'changePlanned', 'waitsApproval', 'hoursOrTemplate', 'employmentGone', 'deletionRightEntries'],
  pay: ['unknownPerson', 'noEmployment', 'needsValidFrom', 'outsideEmployment', 'outsideEmploymentOpen', 'changePlanned', 'waitsApproval', 'payAmount', 'payRowRight', 'employmentGone', 'deletionRightEntries'],
  payComponents: ['unknownPerson', 'noEmployment', 'componentDay', 'amountOrPercent', 'payRowRight', 'deletionPayRight'],
  documents: ['unknownPerson', 'noEmployment', 'fileNamed', 'categoryNamed', 'categoryArchived', 'healthRight'],
}

describe('the reasons an import gives a row', () => {
  it('exist for every target in every language, with the same blanks to fill', () => {
    const blanks = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    for (const [target, keys] of Object.entries(REASONS)) {
      for (const key of keys) {
        const m = IMPORT_MESSAGES[key]
        expect(Object.keys(m).sort(), `${target}: ${key}`).toEqual(['de', 'en', 'nb', 'pl'])
        for (const lang of ['de', 'pl', 'nb'] as const) {
          expect(m[lang], `${target}: ${key} in ${lang}`).not.toBe(m.en)
          expect(blanks(m[lang]), `${target}: ${key} in ${lang}`).toEqual(blanks(m.en))
        }
      }
    }
    expect(new Set(Object.values(REASONS).flat())).toEqual(new Set(Object.keys(IMPORT_MESSAGES)))
    expect(importMessage('de-DE', 'outsideEmployment', { from: '01.01.2025', to: '31.12.2025' })).toBe('Das Datum liegt außerhalb der Beschäftigung: zwischen 01.01.2025 und 31.12.2025')
    expect(importMessage('nb', 'changePlanned', '1. jan. 2027')).toMatch(/^En endring er allerede planlagt for 1\. jan\. 2027:/)
  })

  it('leaves no English reason in the server code of the imports', () => {
    const code = readFileSync(new URL('../server/import.ts', import.meta.url), 'utf8')
    expect(code.match(/\b(invalid|forbidden|conflict|notFound)\(\s*['"`]/g) ?? []).toEqual([])
    expect(code.match(/\bmessage:\s*['"`]/g) ?? []).toEqual([])
    expect(code.match(/\b(invalid|forbidden|conflict)\([^)]*,\s*\[\s*['"`]/g) ?? []).toEqual([])
  })
})

describe('import', () => {
  it('[S216] HR imports people from a spreadsheet: a dry run that writes nothing, missing teams created when ticked, managers from the same file', async () => {
    const tag = unique('imp').replace(/\W/g, '').toLowerCase()
    const team = unique('Plattform')
    const file = csv([
      ['Vorname', 'Nachname', 'E-Mail (Arbeit)', 'Eintritt', 'Team', 'Führungskraft', 'Beschäftigungsart'],
      ['Ada', 'Lovelace', `ada-${tag}@x.de`, '01.02.2024', team, '', 'Angestellt'],
      ['Bo', 'Brand', `bo-${tag}@x.de`, '2024-03-01', team, `ada-${tag}@x.de`, 'Praktikum'],
      ['Cy', 'Nobody', '', '2024-03-01', '', '', ''],
      ['Dee', 'Date', `dee-${tag}@x.de`, '31.02.2024', '', '', ''],
    ])
    const checked = await dryRun(hr, 'people', 'Mitarbeitende.csv', file)
    expect(checked.mapping).toMatchObject({ firstName: 0, lastName: 1, workEmail: 2, startDate: 3, team: 4, manager: 5, relationship: 6 })
    expect(checked.state).toBe('checked')
    expect(checked.counts).toMatchObject({ create: 2, failed: 2 })
    expect(checked.missing).toEqual([{ lookup: 'team', field: 'team', value: team, rows: 2 }])
    expect(await hr.collection('employees').list({ where: { workEmail: `ada-${tag}@x.de` } })).toEqual([])
    const failed = Object.fromEntries(checked.rows.filter((r) => r.status === 'failed').map((r) => [r.line, r.reason]))
    expect(failed[4]).toMatch(/work email, a personnel number/)
    expect(failed[5]).toMatch(/Eintritt/)

    const done = await runIt(hr, checked.id, [`team:${team}`])
    expect(done.state).toBe('done')
    expect(done.counts).toMatchObject({ created: 2, failed: 2 })
    const [ada] = await hr.collection('employees').list({ where: { workEmail: `ada-${tag}@x.de` } })
    const [bo] = await hr.collection('employees').list({ where: { workEmail: `bo-${tag}@x.de` } })
    const [boJob] = await hr.collection('employments').list({ where: { employee: bo!.id } })
    const [made] = await hr.collection('teams').list({ where: { name: team } })
    expect(boJob).toMatchObject({ manager: ada!.id, team: made!.id, relationship: 'intern', startDate: '2024-03-01', state: 'active' })
    expect(done.report?.name).toMatch(/\.csv$/)
    expect(done.canUndo).toBe(true)
  })

  it('[S317] HR imports a spreadsheet whose table starts below a title and an empty row, and may pick the row the column names are in', async () => {
    const tag = unique('head').replace(/\W/g, '').toLowerCase()
    const title = 'HOUSE OF HEALTH – MITARBEITER-STAMMDATEN'
    const file = csv([[title], [], ['Vorname', 'Nachname', 'E-Mail (Arbeit)', 'Eintritt'], ['Anna', 'Muster', `anna-${tag}@x.de`, '01.04.2026'], ['Jonas', 'Beispiel', `jonas-${tag}@x.de`, '01.05.2026']])
    const run = await hr.action<Run & { headerRow: number }>('importStart', { target: 'people', file: await upload(hr, 'Stammdaten.csv', file) })
    expect(run).toMatchObject({ headerRow: 3, mapping: { firstName: 0, lastName: 1, workEmail: 2, startDate: 3 } })
    expect(await hr.action('importHeaderRow', { run: run.id, headerRow: 1 })).toMatchObject({ headerRow: 1, columns: [title], mapping: {} })
    expect(await hr.action('importHeaderRow', { run: run.id, headerRow: 3 })).toMatchObject({ mapping: { firstName: 0, lastName: 1, workEmail: 2, startDate: 3 } })
    await hr.action('importCheck', { run: run.id })
    await settle()
    const done = await runIt(hr, run.id)
    expect(done.counts).toMatchObject({ created: 2 })
    expect(done.rows.map((r) => [r.line, r.status])).toEqual([[4, 'created'], [5, 'created']])
    expect(await hr.collection('employees').list({ where: { workEmail: `jonas-${tag}@x.de` } })).toHaveLength(1)
  })

  it('[S217] a second import finds people by work email, else by personnel number and legal entity, and updates or leaves them as the person chose', async () => {
    const tag = unique('re').replace(/\W/g, '').toLowerCase()
    const entity = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Reimport GmbH') })
    const first = await dryRun(hr, 'people', 'first.csv', csv([
      ['First name', 'Last name', 'Work email', 'Personnel number', 'Legal entity', 'Start', 'Job title'],
      ['Eve', 'Early', `eve-${tag}@x.de`, `E-${tag}`, entity.name, day(-200), 'Engineer'],
      ['Finn', 'Fold', '', `F-${tag}`, entity.name, day(-100), 'Engineer'],
    ]))
    expect(first.counts).toMatchObject({ create: 2 })
    await runIt(hr, first.id)
    const again = csv([
      ['Work email', 'Personnel number', 'Legal entity', 'First name', 'Last name', 'Job title'],
      [`eve-${tag}@x.de`, '', entity.name, 'Eve', 'Earlier', 'Lead engineer'],
      ['', `F-${tag}`, entity.name, 'Finn', 'Fold', 'Engineer'],
      [`eve-${tag}@x.de`, '', '', 'Eve', 'Twice', ''],
    ])
    const leave = await dryRun(hr, 'people', 'again.csv', again, { existing: 'skip' })
    expect(leave.counts).toMatchObject({ skip: 2, failed: 1 })
    expect(leave.rows.find((r) => r.line === 4)?.reason).toBe('Same as row 2')
    expect((await runIt(hr, leave.id)).counts).toMatchObject({ skipped: 2 })

    const change = await dryRun(hr, 'people', 'again.csv', again)
    expect(change.counts).toMatchObject({ update: 2, failed: 1 })
    const changed = await runIt(hr, change.id)
    expect(changed.counts).toMatchObject({ updated: 1, skipped: 1, failed: 1 })
    const [eve] = await hr.collection('employees').list({ where: { workEmail: `eve-${tag}@x.de` } })
    expect(eve!.lastName).toBe('Earlier')
    const [job] = await hr.collection('employments').list({ where: { employee: eve!.id } })
    expect(job!.jobTitle).toBe('Lead engineer')
    expect(await hr.collection('orgAssignments').list({ where: { employment: job!.id } })).toHaveLength(1)
    expect(await hr.collection('employees').list({ where: { lastName: 'Fold' } })).toHaveLength(1)
  })

  it('[S218] HR undoes an import within 7 days: imported people go, newest first, except someone HR changed since', async () => {
    const tag = unique('undo').replace(/\W/g, '').toLowerCase()
    const checked = await dryRun(hr, 'people', 'undo.csv', csv([
      ['First name', 'Last name', 'Work email', 'Start'],
      ['Gil', 'Gone', `gil-${tag}@x.de`, day(-300)],
      ['Hal', 'Here', `hal-${tag}@x.de`, day(-300)],
    ]))
    const done = await runIt(hr, checked.id)
    expect(done.canUndo).toBe(true)
    const [hal] = await hr.collection('employees').list({ where: { workEmail: `hal-${tag}@x.de` } })
    await hr.action('updatePerson', { employee: hal!.id, displayName: 'Hally' })
    await expect(hr.action('removeHire', { employee: hal!.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('importUndo', { run: checked.id })
    await settle()
    const undone = await hr.action<Run>('importStatus', { run: checked.id })
    expect(undone.state).toBe('undone')
    expect(undone.counts).toMatchObject({ undone: 1, kept: 1 })
    expect(await hr.collection('employees').list({ where: { workEmail: `gil-${tag}@x.de` } })).toEqual([])
    expect(await hr.collection('employees').list({ where: { workEmail: `hal-${tag}@x.de` } })).toHaveLength(1)
    await expect(hr.action('importUndo', { run: checked.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S219] an HR team imports only with the import right and only into the legal entities it covers; others are refused', async () => {
    const tag = unique('team').replace(/\W/g, '').toLowerCase()
    const mine = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Nord GmbH') })
    const other = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Süd GmbH') })
    const member = as('member')
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Nord'), people: [people.member.id], legalEntities: [mine.id] })
    try {
      await expect(member.action('importDescribe', { target: 'people' })).rejects.toMatchObject({ status: 403 })
      await expect(member.action('importStart', { target: 'people', file: await upload(member, 'x.csv', 'Work email\na@x.de') })).rejects.toMatchObject({ status: 403 })
      await hr.action('saveHrTeam', { team: team.id, imports: true })
      await settle()
      const described = await member.action<{ fields: { key: string; label: string }[] }>('importDescribe', { target: 'people' })
      expect(described.fields.find((f) => f.key === 'workEmail')?.label).toBe('Work email')
      const file = csv([
        ['First name', 'Last name', 'Work email', 'Legal entity', 'Start', 'Team'],
        ['Ida', 'Inside', `ida-${tag}@x.de`, mine.name, day(-30), ''],
        ['Jon', 'Outside', `jon-${tag}@x.de`, other.name, day(-30), ''],
        ['Kai', 'Nowhere', `kai-${tag}@x.de`, unique('Gibt es nicht GmbH'), day(-30), ''],
        ['Lu', 'Newteam', `lu-${tag}@x.de`, mine.name, day(-30), unique('Neu')],
      ])
      const checked = await dryRun(member, 'people', 'nord.csv', file)
      const status = Object.fromEntries(checked.rows.map((r) => [r.line, r]))
      expect(checked.counts).toMatchObject({ create: 1, failed: 3 })
      expect(status[3]).toMatchObject({ status: 'failed', reason: expect.stringMatching(/HR teams that cover them|import right/) })
      expect(status[4]).toMatchObject({ status: 'failed', reason: expect.stringMatching(/not found/) })
      expect(status[5]).toMatchObject({ status: 'failed', reason: expect.stringMatching(/whole company creates teams/) })
      await expect(dryRun(member, 'teams', 'teams.csv', 'Name\nX')).resolves.toMatchObject({ counts: { failed: 1 } })
      const done = await runIt(member, checked.id)
      expect(done.counts).toMatchObject({ created: 1 })
      await expect(as('colleague').action('importStatus', { run: checked.id })).rejects.toMatchObject({ status: 404 })
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
    }
  })

  it('[S220] HR imports teams inside each other and locations of a legal entity, and a second file updates them', async () => {
    const dept = unique('Technik')
    const sub = unique('Backend')
    const entity = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Ort GmbH') })
    const teams = await dryRun(hr, 'teams', 'teams.csv', csv([
      ['Name', 'Teil von', 'Art', 'Nummer'],
      [sub, dept, 'Team', ''],
      [dept, '', 'Abteilung', 'TEC'],
    ]))
    expect(teams.counts).toMatchObject({ create: 2 })
    expect((await runIt(hr, teams.id)).counts).toMatchObject({ created: 2 })
    const [d] = await hr.collection('teams').list({ where: { name: dept } })
    const [s] = await hr.collection('teams').list({ where: { name: sub } })
    expect(d).toMatchObject({ kind: 'department', code: 'TEC' })
    expect(s!.parent).toBe(d!.id)

    const place = unique('Hamburg')
    const locations = await dryRun(hr, 'locations', 'orte.csv', csv([
      ['Name', 'Ort', 'Land', 'Gesellschaft', 'Feiertage'],
      [place, 'Hamburg', 'de', entity.name, 'DE-HH'],
    ]))
    expect((await runIt(hr, locations.id)).counts).toMatchObject({ created: 1 })
    const [loc] = await hr.collection('locations').list({ where: { name: place } })
    expect(loc).toMatchObject({ city: 'Hamburg', country: 'DE', legalEntity: entity.id, holidayCalendar: 'DE-HH' })

    const renamed = await dryRun(hr, 'locations', 'orte.csv', csv([['Name', 'Ort'], [place, 'Altona']]))
    expect((await runIt(hr, renamed.id)).counts).toMatchObject({ updated: 1 })
    expect((await hr.collection('locations').get(loc!.id))!.city).toBe('Altona')
  })

  it('[S291] under a finished import HR invites the people it created or matched, once each; an unfinished run invites nobody', async () => {
    type Invited = { results: { employee: string; status: string; name: string }[]; total: number; next: number | null; notChosen: boolean; limited: boolean }
    const tag = unique('inv').replace(/\W/g, '').toLowerCase()
    const [entity, known, linked] = await Promise.all([
      hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Invite GmbH') }),
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Kai', lastName: unique('Known'), workEmail: `kai-${tag}@x.de`, startDate: day(30) }),
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Lou', lastName: unique('Linked'), workEmail: `lou-${tag}@x.de`, account: people.guest.id, startDate: day(30) }).catch(() => null),
    ])
    const checked = await dryRun(hr, 'people', 'invite.csv', csv([
      ['First name', 'Last name', 'Work email', 'Personnel number', 'Legal entity', 'Start'],
      ['N0', `New ${tag}`, `n0-${tag}@x.de`, '', '', day(30)],
      ['Nomi', `New ${tag}`, '', `NM-${tag}`, entity.name, day(30)],
      ['Kai', '', `kai-${tag}@x.de`, '', '', ''],
      ...(linked ? [['Lou', '', `lou-${tag}@x.de`, '', '', '']] : []),
    ]))
    // Before the run has finished, nobody is invited.
    await expect(hr.action('inviteImported', { run: checked.id, language: 'pl' })).rejects.toMatchObject({ status: 409 })
    const done = await runIt(hr, checked.id)
    expect(done.state).toBe('done')
    const total = 3 + (linked ? 1 : 0)

    const first = await hr.action<Invited>('inviteImported', { run: checked.id, language: 'pl', from: 0 })
    expect(first).toMatchObject({ total, next: null, notChosen: false, limited: false })
    expect(first.results.map((r) => r.name)).toContain(`N0 New ${tag}`)
    const status = Object.fromEntries(first.results.map((r) => [r.name.split(' ')[0], r.status]))
    expect(status).toMatchObject({ N0: 'invited', Nomi: 'no_email', Kai: 'invited' })
    if (linked) expect(status.Lou).toBe('has_account')
    const [n0] = await hr.collection('employees').list({ where: { workEmail: `n0-${tag}@x.de` } })
    expect(n0!.accountInvite).toMatch(/^[0-9a-f-]{36}$/)
    expect((await hr.collection('employees').get(known.employee))!.accountInvite).toMatch(/^[0-9a-f-]{36}$/)

    // Pressing it again asks nobody twice: open invitations stay as they are.
    const again = await hr.action<Invited>('inviteImported', { run: checked.id, language: 'pl', from: 2 })
    expect(again).toMatchObject({ total, next: null })
    expect(again.results.find((r) => r.employee === known.employee)?.status).toBe('pending')
    expect(again.results.some((r) => r.employee === n0!.id)).toBe(false)
    expect((await hr.collection('employees').get(n0!.id))!.accountInvite).toBe(n0!.accountInvite)
    // Only the person who ran the import sees it.
    await expect(as('member').action('inviteImported', { run: checked.id, language: 'pl' })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S291] an undone import invites nobody', async () => {
    const tag = unique('inv').replace(/\W/g, '').toLowerCase()
    const small = await dryRun(hr, 'people', 'undone.csv', csv([['First name', 'Last name', 'Work email', 'Start'], ['Una', `Undone ${tag}`, `una-${tag}@x.de`, day(30)]]))
    await runIt(hr, small.id)
    await hr.action('importUndo', { run: small.id })
    await settle()
    await expect(hr.action('inviteImported', { run: small.id, language: 'en' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S291] one press asks at most 50 people of the run; the next goes on after them', async () => {
    const ids = Array.from({ length: IMPORT_INVITE_STEP + 1 }, (_, i) => `p${i}`)
    const first = importInviteSlice(ids, 0)
    expect(first).toEqual({ from: 0, slice: ids.slice(0, 50) })
    expect(importInviteSlice(ids, 50)).toEqual({ from: 50, slice: ['p50'] })
    expect(importInviteSlice(ids, 99)).toEqual({ from: 51, slice: [] })
    const invited = async (ask: { id: string }[]) => ({ results: ask.map((p) => ({ employee: p.id, status: 'invited' as const })), notChosen: false })
    const person = (id: string) => ({ id, firstName: id, lastName: 'X', displayName: undefined, account: undefined, accountInvite: undefined, state: 'active' as const })
    expect(await importInviteStep(first.slice.map(person), { from: 0, asked: first.slice.length, total: ids.length }, invited)).toMatchObject({ next: 50 })
    expect(await importInviteStep([person('p50')], { from: 50, asked: 1, total: ids.length }, invited)).toMatchObject({ next: null })
  })

  it('[S291] when the day’s invitations are used up, nobody of the batch is invited, the answer says so and the next press starts at the same place', async () => {
    const person = (id: string, more: Record<string, unknown> = {}) => ({ id, firstName: id, lastName: 'X', displayName: null, account: null, accountInvite: null, state: 'active', ...more }) as unknown as Rec<'employees'>
    const batch = [person('a'), person('b', { accountInvite: 'open' }), person('c')]
    const capped = await importInviteStep(batch, { from: 100, asked: 3, total: 200 }, async () => {
      throw new OpenBaseError(429, 'rate_limited', 'At most 500 invites, new members and codes a day')
    })
    expect(capped).toMatchObject({ next: 100, limited: true, notChosen: false, total: 200 })
    expect(capped.results.map((r) => [r.employee, r.status])).toEqual([['b', 'pending'], ['a', 'later'], ['c', 'later']])
    const asked: string[][] = []
    const ok = await importInviteStep(batch, { from: 100, asked: 3, total: 200 }, async (ask) => {
      asked.push(ask.map((p) => p.id))
      return { results: ask.map((p) => ({ employee: p.id, status: 'invited' as const })), notChosen: false }
    })
    expect(asked).toEqual([['a', 'c']])
    expect(ok).toMatchObject({ next: 103, limited: false })
    await expect(importInviteStep(batch, { from: 0, asked: 3, total: 3 }, async () => { throw new OpenBaseError(500, 'internal', 'down') })).rejects.toMatchObject({ status: 500 })
  })

  it('[S221] an Excel workbook stops at the end of a step, then runs in steps of at most a page of rows, and the time per hire row leaves room in a step', async () => {
    const tag = unique('xl').replace(/\W/g, '').toLowerCase()
    const count = 2 * TEST_PAGE_SIZE + 1
    const rows = Array.from({ length: count }, (_, i) => [`P${i}`, `Person ${tag}`, `p${i}-${tag}@x.de`, String(45658 + i)])
    const book = workbook([['First name', 'Last name', 'Work email', 'Start'], ...rows])
    const checked = await dryRun(hr, 'people', 'people.xlsx', book)
    expect(checked.counts).toMatchObject({ create: count })
    await hr.action('importRun', { run: checked.id, create: [] })
    await hr.action('importStop', { run: checked.id })
    await settle()
    // The stop lands before the first step or while it runs (timers start at once on the platform): either way the run halts at a step's end,
    // which is a page of rows or fewer when the step ran out of time first, as on a slow day.
    const stopped = await hr.action<Run & { done: number }>('importStatus', { run: checked.id })
    expect(stopped.state).toBe('stopped')
    expect(stopped.done).toBeLessThanOrEqual(TEST_PAGE_SIZE)
    expect(await hr.collection('employees').list({ where: { lastName: `Person ${tag}` }, limit: 100 })).toHaveLength(stopped.done)
    await hr.action('importContinue', { run: checked.id })
    const started = Date.now()
    await settle()
    const ms = Date.now() - started
    const done = await hr.action<Run & { done: number }>('importStatus', { run: checked.id })
    expect(done).toMatchObject({ state: 'done', done: count, counts: { created: count } })
    // A step takes at most a page of rows and stops taking more after 60 seconds, so how the rows split depends on the machine's speed; what holds
    // everywhere is that no step took more than a page, the steps hold every row once, and more rows than a page needed more than one step.
    const chunks = await hr.collection('importChunks').list({ where: { run: checked.id, phase: 'run' } })
    const sizes = chunks.map((c) => (c.rows as unknown[]).length)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(TEST_PAGE_SIZE)
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(count)
    expect(sizes.length).toBeGreaterThan(1)
    if (stopped.done) expect(sizes).toContain(stopped.done)
    const perRow = ms / count
    console.log(`[S221] import: ${Math.round(perRow)} ms per hire row, steps of ${sizes.join(', ')} rows`)
    // The platform cuts a step at 120 seconds; one stops taking rows after 60, so the row it started last must finish in the 60 left.
    expect(perRow).toBeLessThan(IMPORT_LIMITS.stepMs)
    const [first] = await hr.collection('employees').list({ where: { workEmail: `p0-${tag}@x.de` } })
    const [job] = await hr.collection('employments').list({ where: { employee: first!.id } })
    expect(job!.startDate).toBe('2025-01-01')

    // The undo also runs in steps, and it takes the people out again.
    await hr.action('importUndo', { run: checked.id })
    await settle()
    expect(await hr.action<Run>('importStatus', { run: checked.id })).toMatchObject({ state: 'undone', counts: { undone: count } })
    expect((await hr.collection('employees').list({ where: { lastName: `Person ${tag}` }, limit: 100 })).filter((p) => p.state !== 'erased')).toEqual([])
  }, 2 * UPKEEP_MS)
})

/** A minimal XLSX workbook with one sheet of inline strings; numbers stay numbers. */
function workbook(rows: string[][]): Uint8Array {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const col = (i: number) => String.fromCharCode(65 + i)
  const sheet = rows
    .map((r, y) => `<row r="${y + 1}">${r.map((v, x) => (/^\d+$/.test(v) && y > 0 ? `<c r="${col(x)}${y + 1}" s="1"><v>${v}</v></c>` : `<c r="${col(x)}${y + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`)).join('')}</row>`)
    .join('')
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="People" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
    'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
  })
}

