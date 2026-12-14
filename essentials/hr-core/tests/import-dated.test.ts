import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, day, hr, people, settle, unique, type Hired } from './helpers'

type Run = {
  id: string
  state: string
  mapping: Record<string, number>
  counts: Record<string, number>
  rows: { line: number; status: string; reason: string | null; issues: string[] }[]
}
type Client = typeof hr

const csv = (rows: (string | number)[][]) => rows.map((r) => r.join(';')).join('\n')

async function dryRun(client: Client, target: string, body: string, input: Record<string, unknown> = {}): Promise<Run> {
  const file = await client.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: `${target}.csv` })
  const run = await client.action<Run>('importStart', { target, file, ...input })
  await client.action('importCheck', { run: run.id })
  await settle()
  return client.action<Run>('importStatus', { run: run.id })
}

async function runIt(client: Client, run: string): Promise<Run> {
  await client.action('importRun', { run })
  await settle()
  return client.action<Run>('importStatus', { run })
}

async function undo(client: Client, run: string): Promise<Run> {
  await client.action('importUndo', { run })
  await settle()
  return client.action<Run>('importStatus', { run })
}

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

const byLine = (run: Run) => Object.fromEntries(run.rows.map((r) => [r.line, r]))

describe('import of dated entries, pay, documents and added fields', () => {
  it('[S222] HR imports the org history valid since past dates; today’s values follow it, and an undo takes the new entries back', async () => {
    const email = `${unique('hist').replace(/\W/g, '').toLowerCase()}@x.de`
    const [a, b, made] = await Promise.all([
      hr.action<{ id: string }>('saveTeam', { name: unique('Alt') }),
      hr.action<{ id: string }>('saveTeam', { name: unique('Neu') }),
      hireNow({ firstName: 'Ina', lastName: unique('Historie'), workEmail: email, startDate: day(-400) }),
    ])
    const [foundA, foundB] = await Promise.all([a, b].map((t) => hr.collection('teams').get(t.id)))
    const teamA = foundA!.name
    const teamB = foundB!.name
    const checked = await dryRun(hr, 'orgHistory', csv([
      ['E-Mail (Arbeit)', 'Gültig ab', 'Team', 'Stelle'],
      [email, day(-400), teamA, 'Junior'],
      [email, day(-200), teamB, 'Senior'],
      [email, day(-30), '', 'Lead'],
      [email, day(-500), teamA, ''],
    ]))
    expect(checked.mapping).toMatchObject({ workEmail: 0, validFrom: 1, team: 2, jobTitle: 3 })
    expect(checked.counts).toMatchObject({ update: 1, create: 2, failed: 1 })
    expect(byLine(checked)[5]?.reason).toMatch(/^The date lies outside the employment: from .+ on$/)
    const done = await runIt(hr, checked.id)
    expect(done.counts).toMatchObject({ updated: 1, created: 2, failed: 1 })
    const entries = (await hr.collection('orgAssignments').list({ where: { employment: made.id } })).sort((x, y) => x.validFrom.localeCompare(y.validFrom))
    expect(entries.map((e) => [e.validFrom, e.team, e.jobTitle])).toEqual([
      [day(-400), a.id, 'Junior'],
      [day(-200), b.id, 'Senior'],
      [day(-30), b.id, 'Lead'],
    ])
    expect(await hr.collection('employments').get(made.id)).toMatchObject({ team: b.id, jobTitle: 'Lead' })

    const back = await undo(hr, checked.id)
    expect(back.counts).toMatchObject({ undone: 2 })
    expect((await hr.collection('orgAssignments').list({ where: { employment: made.id } })).map((e) => e.validFrom)).toEqual([day(-400)])
    expect(await hr.collection('employments').get(made.id)).toMatchObject({ team: a.id, jobTitle: 'Junior' })
  })

  it('[S253] pay components: fixed amounts and a percent of base pay, a row naming an existing one changes it, and an undo takes the new ones back', async () => {
    const email = `${unique('teile').replace(/\W/g, '').toLowerCase()}@x.de`
    const made = await hireNow({ firstName: 'Tom', lastName: unique('Teile'), workEmail: email, startDate: day(-300) })
    await hr.action('setPay', { employment: made.id, validFrom: day(-300), amount: { amount: '4000', currency: 'EUR' }, interval: 'month' })
    const first = await dryRun(hr, 'payComponents', csv([
      ['Work email', 'Kind', 'Name', 'Amount', 'Percent', 'Paid', 'Valid from', 'Until'],
      [email, 'Benefit in kind', 'Job ticket', '49.00 EUR', '', 'Every month', day(-300), ''],
      [email, 'Allowance', 'Holiday allowance', '', '50', 'Every year', day(-300), ''],
      [email, 'Bonus', 'Bonus 2026', '1500.00 EUR', '', 'Once', day(-20), ''],
      [email, 'Allowance', 'Both', '10.00 EUR', '5', 'Every month', day(-300), ''],
    ]))
    expect(first.counts).toMatchObject({ create: 3, failed: 1 })
    expect(byLine(first)[5]?.reason).toMatch(/amount or a percent/)
    expect((await runIt(hr, first.id)).counts).toMatchObject({ created: 3 })
    const parts = await hr.collection('payComponents').list({ where: { employment: made.id } })
    expect(Object.fromEntries(parts.map((c) => [c.name, [c.kind, c.recurrence, c.amount.amount, c.percent ?? null]]))).toEqual({
      'Job ticket': ['benefit', 'monthly', '49.00', null],
      'Holiday allowance': ['allowance', 'yearly', '2000.00', 50],
      'Bonus 2026': ['bonus', 'once', '1500.00', null],
    })
    const again = await dryRun(hr, 'payComponents', csv([
      ['Work email', 'Kind', 'Name', 'Amount', 'Paid', 'Valid from'],
      [email, 'Benefit in kind', 'job ticket', '58.00 EUR', 'Every month', day(-300)],
    ]))
    expect(again.counts).toMatchObject({ update: 1 })
    expect((await runIt(hr, again.id)).counts).toMatchObject({ updated: 1 })
    expect((await hr.collection('payComponents').list({ where: { employment: made.id, name: 'Job ticket' } }))[0]?.amount.amount).toBe('58.00')
    // The undo takes back what nobody changed since: the job ticket the second list changed stays.
    await undo(hr, first.id)
    expect((await hr.collection('payComponents').list({ where: { employment: made.id } })).map((c) => c.name)).toEqual(['Job ticket'])
  })

  it('[S223] working time and base pay valid since past dates; an HR team without the pay right imports the working time and no pay', async () => {
    const entity = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Lohn GmbH') })
    const number = unique('PN').replace(/\W/g, '')
    const [made, team] = await Promise.all([
      hireNow({ firstName: 'Jo', lastName: unique('Zeit'), personnelNumber: number, legalEntity: entity.id, startDate: day(-300) }),
      hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Lohn'), people: [people.member.id], legalEntities: [entity.id], imports: true }),
    ])
    try {
      await settle()
      const member = as('member')
      const time = await dryRun(member, 'workingTime', csv([
        ['Personnel number', 'Legal entity', 'Valid from', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
        [number, entity.name, day(-300), 8, 8, 8, 8, 8],
        [number, entity.name, day(-60), 6, 6, 6, 6, 0],
        [number, entity.name, day(-10), '', '', '', '', ''],
      ]))
      expect(time.counts).toMatchObject({ create: 2, failed: 1 })
      expect(byLine(time)[4]?.reason).toMatch(/hours of the weekdays/)
      expect((await runIt(member, time.id)).counts).toMatchObject({ created: 2 })
      const now = (await hr.collection('workingTimes').list({ where: { employment: made.id } })).sort((x, y) => y.validFrom.localeCompare(x.validFrom))[0]
      expect(now).toMatchObject({ validFrom: day(-60), weeklyHours: 24 })

      const payFile = csv([
        ['Personalnummer', 'Gesellschaft', 'Gültig ab', 'Bruttobetrag', 'Bezahlt je', 'Grund'],
        [number, entity.name, day(-300), '4.000,00 EUR', 'Monatsgehalt', 'Einstellung'],
        [number, entity.name, day(-60), '4.400,00 EUR', 'Monatsgehalt', 'Gehaltserhöhung'],
      ])
      const refused = await dryRun(member, 'pay', payFile)
      expect(refused.counts).toMatchObject({ failed: 2 })
      expect(byLine(refused)[2]?.reason).toMatch(/pay right/)
      const paid = await dryRun(hr, 'pay', payFile)
      expect(paid.counts).toMatchObject({ create: 2 })
      expect((await runIt(hr, paid.id)).counts).toMatchObject({ created: 2 })
      const entries = (await hr.collection('payEntries').list({ where: { employment: made.id } })).sort((x, y) => x.validFrom.localeCompare(y.validFrom))
      expect(entries.map((p) => [p.validFrom, p.amount, p.interval, p.reason])).toEqual([
        [day(-300), { amount: '4000.00', currency: 'EUR' }, 'month', 'hire'],
        [day(-60), { amount: '4400.00', currency: 'EUR' }, 'month', 'raise'],
      ])
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
    }
  })

  it('[S224] HR files documents uploaded with a list into the personnel file without telling anyone; health documents need the personal-details right', async () => {
    const entity = await hr.action<{ id: string; name: string }>('saveLegalEntity', { name: unique('Akte GmbH') })
    const email = `${unique('akte').replace(/\W/g, '').toLowerCase()}@x.de`
    const upload = (name: string) => hr.files.upload(new Blob([`%PDF ${name}`], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name })
    const [made, health, ...files] = await Promise.all([
      hireNow({ firstName: 'Kim', lastName: unique('Akte'), workEmail: email, legalEntity: entity.id, startDate: day(-100) }),
      hr.action<{ id: string; name: string }>('saveDocumentCategory', { name: unique('Atteste'), health: true }),
      upload('vertrag.pdf'),
      upload('attest.pdf'),
    ] as const)
    const list = csv([
      ['E-Mail (Arbeit)', 'Datei', 'Kategorie', 'Titel', 'Datum'],
      [email, 'vertrag.pdf', 'Verträge und Nachträge', 'Arbeitsvertrag', day(-100)],
      [email, 'attest.pdf', health.name, '', day(-20)],
      [email, 'fehlt.pdf', 'Verträge und Nachträge', 'Fehlt', ''],
    ])
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Akte'), people: [people.member.id], legalEntities: [entity.id], imports: true })
    try {
      await settle()
      const member = as('member')
      const mine = await member.files.upload(new Blob(['%PDF attest'], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name: 'attest.pdf' })
      const asTeam = await member.files.upload(new Blob([list], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: 'akte.csv' })
      const teamRun = await member.action<Run>('importStart', { target: 'documents', file: asTeam, attachments: [mine] })
      await member.action('importCheck', { run: teamRun.id })
      await settle()
      const teamChecked = await member.action<Run>('importStatus', { run: teamRun.id })
      expect(byLine(teamChecked)[3]?.reason).toMatch(/personal-details right/)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
    }
    const file = await hr.files.upload(new Blob([list], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: 'akte.csv' })
    const run = await hr.action<Run>('importStart', { target: 'documents', file, attachments: files })
    await hr.action('importCheck', { run: run.id })
    await settle()
    const checked = await hr.action<Run>('importStatus', { run: run.id })
    expect(checked.counts).toMatchObject({ create: 2, failed: 1 })
    expect(byLine(checked)[4]?.reason).toMatch(/fehlt\.pdf/)
    expect((await runIt(hr, run.id)).counts).toMatchObject({ created: 2 })
    const docs = await hr.collection('personnelDocuments').list({ where: { employee: made.employee } })
    expect(docs.map((d) => d.title).sort()).toEqual(['Arbeitsvertrag', 'attest'])
    expect(docs.find((d) => d.title === 'Arbeitsvertrag')).toMatchObject({ date: day(-100), source: 'hr' })
    expect((await undo(hr, run.id)).counts).toMatchObject({ undone: 2 })
    expect(await hr.collection('personnelDocuments').list({ where: { employee: made.employee } })).toEqual([])
  })

  it('[S225] fields the workspace added to people and employments are columns of the people import', async () => {
    await hr.defineCustomField({ collection: 'employees', key: 'importShoe', type: 'number', label: 'Shoe size', labels: { de: 'Schuhgröße' } })
    await hr.defineCustomField({ collection: 'employments', key: 'importGrade', type: 'enum', label: 'Grade', options: [{ value: 'g1', label: 'Grade 1', labels: { de: 'Stufe 1' } }, { value: 'g2', label: 'Grade 2', labels: { de: 'Stufe 2' } }] })
    const email = `${unique('feld').replace(/\W/g, '').toLowerCase()}@x.de`
    const described = await hr.action<{ fields: { key: string; label: string }[] }>('importDescribe', { target: 'people' })
    expect(described.fields.map((f) => f.key)).toEqual(expect.arrayContaining(['$importShoe', 'employment.$importGrade']))
    const checked = await dryRun(hr, 'people', csv([
      ['Vorname', 'Nachname', 'E-Mail (Arbeit)', 'Eintritt', 'Schuhgröße', 'Grade'],
      ['Lia', 'Feld', email, day(-10), '39', 'Stufe 2'],
    ]))
    expect(checked.mapping).toMatchObject({ $importShoe: 4, 'employment.$importGrade': 5 })
    expect((await runIt(hr, checked.id)).counts).toMatchObject({ created: 1 })
    const [person] = await hr.collection('employees').list({ where: { workEmail: email } })
    const [job] = await hr.collection('employments').list({ where: { employee: person!.id } })
    expect(person!.$importShoe).toBe(39)
    expect(job!.$importGrade).toBe('g2')

    const again = await dryRun(hr, 'people', csv([['E-Mail (Arbeit)', 'Schuhgröße'], [email, '40']]))
    expect((await runIt(hr, again.id)).counts).toMatchObject({ updated: 1 })
    expect((await hr.collection('employees').get(person!.id))!.$importShoe).toBe(40)
  })
})
