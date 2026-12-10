import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { decodeEzla, readEzla, validPesel } from '../shared/ezla'
import { as, company, hr, memberAsHr, people, plannedEveryDay, settle, type Company } from './helpers'

/**
 * The e-ZLA import (PL63): synthetic files in the format ZUS publishes (https://www.zus.pl/ezla/eksport-e-zla-z-ezus).
 * Every PESEL here is made up, with a valid check digit; no file of a real payer was used.
 */

type Row = { line: number; reference: string; outcome: string; reason: string | null; person: string | null; absence: string | null; was: { from: string; to: string } | null; applied?: string }
type Run = { id: string; state: string; counts: Record<string, number>; rows: Row[]; remaining: number; peselReadable?: boolean }
type Absence = { id: string; person: string; type: string; state: string; startDate: string; endDate: string; openEnd: boolean | null }
type Certificate = { absence: string; state: string; kind: string | null; reference: string | null; codes: string | null; imported: string | null; cancelled: boolean | null }

/** A made-up PESEL: ten digits and their check digit. */
const pesel = (ten: string) => {
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]
  const sum = weights.reduce((s, w, i) => s + w * Number(ten[i]), 0)
  return `${ten}${(10 - (sum % 10)) % 10}`
}
const ANNA = pesel('9001010123')
const OLA = pesel('8805050456')
const NOBODY = pesel('7702020789')

const HEADER =
  'Seria,Numer,PESEL,Imię ubezpieczonego,Nazwisko ubezpieczonego,Miejsce ubezpieczenia,Seria i numer paszportu,Data urodzenia,Kod pocztowy,Miejscowość,Ulica,Numer domu,Numer lokalu,Data początku niezdolności,Data końca niezdolności,Data początku pobytu w szpitalu,Data końca pobytu w szpitalu,Wskazanie lekarskie,Kody literowe choroby,Numer statystyczny choroby,Kod pokrewieństwa,Data urodzenia osoby pod opieką,Rodzaj identyfikatora płatnika,Identyfikator płatnika,Nazwa ZOZ,Kod pocztowy ZOZ,Miejscowość ZOZ,Ulica ZOZ,Numer domu ZOZ,Numer lokalu ZOZ,Identyfikator lekarza,Imię lekarza,Nazwisko lekarza,Data wystawienia zaświadczenia,Status zaświadczenia'

type Note = { series?: string; number: string; pesel: string; from: string; to: string; codes?: string; status?: string; passport?: string; care?: boolean; first?: string; last?: string }

/** One row of the export, its 35 columns in ZUS's order. */
function row(n: Note): string {
  const cells = [
    n.series ?? 'ZX', n.number, n.pesel, n.first ?? 'Łucja', n.last ?? 'Śliwińska', '1', n.passport ?? '', '', '00950', 'Łódź', 'Piotrkowska', '1', '', n.from, n.to, '', '', '2',
    n.codes ?? '', '', n.care ? '1' : '', n.care ? '2040-01-01' : '', '1', '1234563218', 'Przychodnia Zdrowia', '00950', 'Łódź', 'Główna', '2', '', '123', 'Ewa', 'Żak', n.from, n.status ?? 'WYSTAWIONE',
  ]
  // RFC 4180: a cell with a comma in quotes (ZUS does not say how several code letters share their column).
  return cells.map((cell) => (cell.includes(',') ? `"${cell}"` : cell)).join(',')
}

const csv = (...notes: Note[]) => [HEADER, ...notes.map(row)].join('\r\n') + '\r\n'

// The Polish letters of the fixtures in Windows-1250, as Excel saves a file again on a Polish Windows.
const CP1250: Record<string, number> = { '–': 0x96, ą: 0xb9, ć: 0xe6, ę: 0xea, ł: 0xb3, ń: 0xf1, ó: 0xf3, ś: 0x9c, ź: 0x9f, ż: 0xbf, Ł: 0xa3, Ś: 0x8c, Ż: 0xaf }
const cp1250 = (text: string) => new Uint8Array([...text].map((ch) => (ch.charCodeAt(0) < 0x80 ? ch.charCodeAt(0) : CP1250[ch]!)))
const utf8 = (text: string) => new TextEncoder().encode(text)

let c: Company

async function check(client: typeof hr, bytes: Uint8Array, name = 'e-zla.csv'): Promise<Run> {
  const file = await client.files.upload(new Blob([new Uint8Array(bytes)], { type: 'text/csv' }), { collection: 'ezlaImports', field: 'source', name })
  return client.action<Run>('ezlaCheck', { file })
}

async function applyAll(run: Run): Promise<Run> {
  let now = run
  for (let i = 0; i < 20 && now.remaining > 0; i++) now = await hr.action<Run>('ezlaApply', { import: run.id })
  await settle()
  return now
}

const certificateOf = async (absence: string) => ((await hr.collection('certificates').list({ where: { absence }, limit: 1 })) as Certificate[])[0]
const sickOf = async (startDate: string) => ((await hr.collection('absences').list({ where: { person: people.employee.id, startDate }, limit: 5 })) as Absence[]).filter((a) => a.state !== 'withdrawn')

beforeAll(async () => {
  c = await company('PL')
  await plannedEveryDay(c, '2045-01-01', '2045-12-31')
  await fakeHolder('personal-details@1', {
    records: [
      { employee: c.employee, nationalIdType: 'pesel', nationalId: ANNA },
      { employee: c.colleague, nationalIdType: 'pesel', nationalId: OLA },
    ],
  })
})

describe('the e-ZLA export of PUE ZUS (PL63)', () => {
  it('[S105] reads ZUS’s columns in UTF-8 and in Windows-1250 alike; a malformed row, a passport, a care note and a status to check are each named', () => {
    const text = csv(
      { number: '1000001', pesel: ANNA, from: '2045-03-06', to: '2045-03-10', codes: 'A,B' },
      { number: '1000002', pesel: '', passport: 'XY123', from: '2045-03-06', to: '2045-03-10' },
      { number: '1000003', pesel: ANNA, from: '2045-03-06', to: '2045-03-10', care: true },
      { number: '1000004', pesel: ANNA, from: '2045-03-06', to: '2045-03-10', status: 'Wsteczne – do wyjaśnienia' },
      { number: '1000005', pesel: ANNA, from: '2045-03-10', to: '2045-03-06' },
      { number: '1000006', pesel: '90010101230', from: '2045-03-06', to: '2045-03-10' },
      { number: '1000007', pesel: ANNA, from: '2045-03-06', to: '2045-03-10', status: 'Anulowane' },
    )
    const a = readEzla(utf8(text))
    const b = readEzla(cp1250(text))
    expect(decodeEzla(cp1250('Imię, Łódź'))).toBe('Imię, Łódź')
    expect(a.missing).toEqual([])
    expect(b).toEqual(a)
    expect(a.notes.map((n) => [n.reference, n.problem])).toEqual([
      ['ZX 1000001', null],
      ['ZX 1000002', 'passport'],
      ['ZX 1000003', 'care'],
      ['ZX 1000004', 'status-backdated'],
      ['ZX 1000005', 'bad-dates'],
      ['ZX 1000006', 'bad-pesel'],
      ['ZX 1000007', null],
    ])
    expect(a.notes[0]).toMatchObject({ line: 2, codes: 'AB', initials: 'ŁŚ', cancelled: false, from: '2045-03-06', to: '2045-03-10', issuedOn: '2045-03-06' })
    expect(a.notes[6]?.cancelled).toBe(true)
    expect(validPesel(ANNA) && validPesel(OLA)).toBe(true)
    // A row one column short, as in ZUS's own one-note sample, would put the end date where the start is.
    const short = readEzla(utf8(`${HEADER}\r\n${row({ number: '1000008', pesel: ANNA, from: '2045-03-06', to: '2045-03-10' }).replace(',1,,,00950', ',1,,00950')}`))
    expect(short.notes[0]?.problem).toBe('columns')
    expect(readEzla(utf8('Name,Day\nA,2045-03-06')).missing).toEqual(expect.arrayContaining(['pesel', 'series', 'number']))
  })

  it('[S106] HR sees what the file would do before anything is written; the import creates the sick period with its e-ZLA, and the same file again changes nothing', async () => {
    const file = cp1250(csv({ number: '2000001', pesel: ANNA, from: '2045-04-03', to: '2045-04-07', codes: 'B' }, { number: '2000002', pesel: NOBODY, from: '2045-04-03', to: '2045-04-07' }))
    const run = await check(hr, file)
    expect(run.peselReadable).toBe(true)
    expect(run.counts).toMatchObject({ create: 1, unmatched: 1 })
    expect(run.rows.map((r) => [r.line, r.outcome, r.reason])).toEqual([
      [2, 'create', null],
      [3, 'unmatched', 'no-pesel-match'],
    ])
    expect(JSON.stringify(run)).not.toContain(ANNA)
    expect(await sickOf('2045-04-03')).toEqual([])

    const done = await applyAll(run)
    expect(done).toMatchObject({ state: 'applied', remaining: 0 })
    const [sick] = await sickOf('2045-04-03')
    expect(sick).toMatchObject({ type: 'sick', state: 'approved', endDate: '2045-04-07' })
    expect(await certificateOf(sick!.id)).toMatchObject({ state: 'received', kind: 'e-zla', reference: 'ZX 2000001', codes: 'B', imported: 'created' })
    expect((await hr.collection('certificates').list({ where: { absence: sick!.id }, limit: 5 })).length).toBe(1)

    const again = await check(hr, file)
    expect(again.counts).toMatchObject({ create: 0, update: 0, cancel: 0, unchanged: 1, unmatched: 1 })
    expect(again.rows[0]).toMatchObject({ outcome: 'unchanged', reason: 'known' })
    expect((await applyAll(again)).state).toBe('applied')
    expect(await sickOf('2045-04-03')).toHaveLength(1)
  })

  it('[S107] a note completes the sick period the person reported with an open end: period, number and code letters', async () => {
    const ill = await as('employee').action<{ id: string }>('requestAbsence', { type: 'sick', startDate: '2045-05-08', openEnd: true })
    await settle()
    const run = await check(hr, utf8(csv({ number: '3000001', pesel: ANNA, from: '2045-05-08', to: '2045-05-19', codes: 'A' })))
    expect(run.rows[0]).toMatchObject({ outcome: 'update', absence: ill.id, was: { from: '2045-05-08' } })
    await applyAll(run)
    const [sick] = (await hr.collection('absences').list({ where: { id: ill.id }, limit: 1 })) as Absence[]
    expect(sick).toMatchObject({ state: 'approved', startDate: '2045-05-08', endDate: '2045-05-19' })
    expect(sick?.openEnd ?? null).toBeNull()
    expect(await certificateOf(ill.id)).toMatchObject({ state: 'received', kind: 'e-zla', reference: 'ZX 3000001', codes: 'A', imported: 'completed' })
  })

  it('[S108] a cancelled note takes back the sick period the import made; the corrected note in the same file makes the new one', async () => {
    const first = csv({ number: '4000001', pesel: ANNA, from: '2045-06-05', to: '2045-06-09' })
    await applyAll(await check(hr, utf8(first)))
    const [made] = await sickOf('2045-06-05')
    expect(made?.state).toBe('approved')

    // The doctor cancelled it and issued a corrected note for a longer period: both rows in the next export.
    const next = csv({ number: '4000002', pesel: ANNA, from: '2045-06-05', to: '2045-06-14' }, { number: '4000001', pesel: ANNA, from: '2045-06-05', to: '2045-06-09', status: 'ANULOWANE' })
    const run = await check(hr, utf8(next))
    expect(run.rows.map((r) => [r.line, r.outcome, r.reason])).toEqual([
      [2, 'create', null],
      [3, 'cancel', null],
    ])
    await applyAll(run)
    const after = await sickOf('2045-06-05')
    expect(after.find((a) => a.id === made!.id)?.state).toBe('cancelled')
    expect(after.find((a) => a.id !== made!.id)).toMatchObject({ state: 'approved', endDate: '2045-06-14' })
    expect(await certificateOf(made!.id)).toMatchObject({ cancelled: true, state: 'none' })
    expect((await check(hr, utf8(next))).counts).toMatchObject({ create: 0, cancel: 0, unchanged: 2 })
  })

  it('[S108] a cancelled note of a sick period someone entered leaves the period and marks the note cancelled for HR to check; one Leave never had changes nothing', async () => {
    // A sick period HR entered by hand and the import completed stays when its note is cancelled.
    const own = await hr.action<{ id: string }>('requestAbsence', { type: 'sick', person: people.employee.id, startDate: '2045-07-03', endDate: '2045-07-05' })
    await settle()
    await applyAll(await check(hr, utf8(csv({ number: '4000003', pesel: ANNA, from: '2045-07-03', to: '2045-07-05' }))))
    const cancelled = await check(hr, utf8(csv({ number: '4000003', pesel: ANNA, from: '2045-07-03', to: '2045-07-05', status: 'Anulowane' })))
    expect(cancelled.rows[0]).toMatchObject({ outcome: 'cancel', reason: 'kept', absence: own.id })
    await applyAll(cancelled)
    expect((await sickOf('2045-07-03')).find((a) => a.id === own.id)?.state).toBe('approved')
    expect(await certificateOf(own.id)).toMatchObject({ cancelled: true, state: 'expected', reference: 'ZX 4000003' })

    // A cancelled note Leave never had changes nothing.
    expect((await check(hr, utf8(csv({ number: '4000009', pesel: ANNA, from: '2045-07-10', to: '2045-07-12', status: 'ANULOWANE' })))).rows[0]).toMatchObject({ outcome: 'unchanged', reason: 'not-imported' })
  })

  it('[S109] overlaps are not imported: another absence on those days, or two notes of one file over the same days', async () => {
    await hr.action('requestAbsence', { type: 'unpaid', person: people.employee.id, startDate: '2045-08-07', endDate: '2045-08-11' })
    await settle()
    const run = await check(
      hr,
      utf8(
        csv(
          { number: '5000001', pesel: ANNA, from: '2045-08-09', to: '2045-08-15' },
          { number: '5000002', pesel: ANNA, from: '2045-09-04', to: '2045-09-08' },
          { number: '5000003', pesel: ANNA, from: '2045-09-06', to: '2045-09-12' },
          { number: '5000002', pesel: ANNA, from: '2045-09-04', to: '2045-09-08' },
        ),
      ),
    )
    expect(run.rows.map((r) => [r.line, r.outcome, r.reason])).toEqual([
      [2, 'unmatched', 'overlap'],
      [3, 'create', null],
      [4, 'unmatched', 'overlap'],
      [5, 'unchanged', 'duplicate'],
    ])
    const done = await applyAll(run)
    expect(done.rows.filter((r) => r.applied === 'done')).toHaveLength(1)
    expect(((await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2045-09-04' }, limit: 5 })) as Absence[]).map((a) => a.state)).toEqual(['approved'])
  })

  it('[S110] only HR (leave) with the health role imports; without HR Core’s PESELs nobody is matched and the preview says why', async () => {
    const file = utf8(csv({ number: '6000001', pesel: ANNA, from: '2045-10-02', to: '2045-10-06' }))
    await expect(check(as('employee'), file)).rejects.toMatchObject({ status: 403 })
    expect(await as('employee').collection('ezlaImports').list({ limit: 5 }).catch(() => [])).toEqual([])
    await memberAsHr(false)
    await expect(check(as('member'), file)).rejects.toMatchObject({ status: 403 })
    await memberAsHr(true)
    await expect(check(hr, utf8('Name,Day\nA,2045-03-06'))).rejects.toMatchObject({ status: 400 })

    const details = await fakeHolder('personal-details@1', { records: [] })
    const run = await check(hr, file)
    expect(run.peselReadable).toBe(false)
    expect(run.rows[0]).toMatchObject({ outcome: 'unmatched', reason: 'no-pesel-access' })
    await details.remove()
    await fakeHolder('personal-details@1', { records: [{ employee: c.employee, nationalIdType: 'pesel', nationalId: ANNA }, { employee: c.colleague, nationalIdType: 'pesel', nationalId: OLA }] })
  })

  it('[S111] an imported sick period reaches payroll like any other, with its e-ZLA received', async () => {
    await applyAll(await check(hr, utf8(csv({ number: '7000001', pesel: ANNA, from: '2045-11-06', to: '2045-11-10' }))))
    const month = await hr.action<{ sickDetails: boolean; absences: { category: string; startDate: string; certificate?: string; certificateKind?: string | null }[] }>('payrollMonth', { legalEntity: c.entity, month: '2045-11' })
    expect(month.sickDetails).toBe(true)
    expect(month.absences.find((a) => a.startDate === '2045-11-06')).toMatchObject({ category: 'sick', certificate: 'received', certificateKind: 'e-zla' })
  })
})
