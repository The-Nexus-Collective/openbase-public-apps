import { expect, it } from 'vitest'
import type { Period } from '../openbase.app'
import { sale } from './sales-support'
import { admin, close, cr, dr, entry, operator, posted, report, reverse, reviewer, setup, type Scope } from './support'

const lines = [dr('expense', '10'), cr('bank', '10')]
const set = (book: string, prefix = 'GJ', revision = 0, client = admin) =>
  client.action<{id: string; revision: number}>('setJournalPrefix', { book, prefix, revision })
const apply = (scope: Scope, version: number, chart: string) => admin.action('applyChart', { ...scope, version, chart })
const numbered = async (name: string, shared = false) => {
  const { scope, p } = await setup(name, shared)
  const chart = await set(scope.book)
  await apply(scope, p.version, chart.id)
  return { scope, chart }
}
const write = (scope: Scope, reference: string, client = admin) =>
  client.action<{operation: string; replay: boolean; journalNumber: string}>('postEntry', {
    ...scope, day: '2026-01-02', reference, lines, kind: 'general',
  })

it('[S50] every line shares the journal number and retries never consume the next one', async () => {
  const { scope } = await numbered('Numbered')
  const original = await write(scope, 'Doc A')
  expect(original.journalNumber).toBe('GJ/2026-01/0001')
  expect(await write(scope, 'Doc A')).toEqual({ ...original, replay: true })
  await expect(entry(scope, 'Doc A', lines)).rejects.toMatchObject({ status: 409 })
  await entry(scope, 'Opening B', lines, 'opening')
  const state = await report(scope)
  const rest = await report(scope, admin, state.size)
  expect([...state.journal, ...rest.journal].map(r => r.journalNumber).sort()).toEqual([
    'GJ/2026-01/0001', 'GJ/2026-01/0001', 'GJ/2026-01/0002', 'GJ/2026-01/0002',
  ])
})

it('a numbered reversal uses a fresh number once and retains the original reference', async () => {
  const { scope } = await numbered('Reverse')
  const posted = await write(scope, 'Doc')
  await reverse(scope, posted.operation)
  expect(await reverse(scope, posted.operation)).toMatchObject({ replay: true })
  const state = await report(scope)
  const rest = await report(scope, admin, state.size)
  expect([...state.journal, ...rest.journal].filter(l => l.reversal).map(l => [l.reference, l.journalNumber])).toEqual([
    ['Doc', 'GJ/2026-01/0002'], ['Doc', 'GJ/2026-01/0002'],
  ])
  expect((await write(scope, 'After')).journalNumber).toBe('GJ/2026-01/0003')
})

it('[S51] failed entries leave the number free and nineteen lines plus one number fit together', async () => {
  const { scope } = await numbered('Boundary')
  const split = (n: number) => [...Array.from({ length: n - 1 }, () => dr('expense', '1')), cr('bank', String(n - 1))]
  await expect(entry(scope, 'Big', split(20))).rejects.toMatchObject({ status: 400 })
  await expect(entry(scope, 'Invalid', [dr('expense', '1'), cr('bank', '2')])).rejects.toMatchObject({ status: 400 })
  expect((await report(scope)).journal).toEqual([])
  expect(await entry(scope, 'Max', split(19))).toMatchObject({ journalNumber: 'GJ/2026-01/0001' })
  expect((await report(scope)).trial.find(r => r.account === 'expense')?.debit).toBe('18.00')
})

it('numbering restarts in another company and in a new month', async () => {
  const a = await numbered('Company A')
  const b = await numbered('Company B')
  expect((await write(a.scope, 'A')).journalNumber).toBe('GJ/2026-01/0001')
  expect((await write(b.scope, 'A')).journalNumber).toBe('GJ/2026-01/0001')
  const book = a.scope.book
  const feb = await admin.action<Period>('openPeriod', { book, month: '2026-02' })
  const second = { book, period: feb.id }
  await apply(second, feb.version, a.chart.id)
  const next = await admin.action('postEntry', { ...second, day: '2026-02-01', reference: 'A', lines, kind: 'opening' })
  expect(next).toMatchObject({ journalNumber: 'GJ/2026-02/0001' })
})

it('a new prefix preserves earlier numbers, earlier unnumbered entries and the running series', async () => {
  const { scope, p } = await setup('Prefix')
  await entry(scope, 'Before', lines)
  const first = await set(scope.book)
  expect(await set(scope.book)).toEqual(first)
  await apply(scope, p.version + 1, first.id)
  await write(scope, 'First')
  const next = await set(scope.book, 'GL', 1)
  await apply(scope, (await report(scope)).period.version, next.id)
  expect((await write(scope, 'Second')).journalNumber).toBe('GL/2026-01/0002')
  expect((await write(scope, 'First')).journalNumber).toBe('GJ/2026-01/0001')
  expect((await entry(scope, 'Before', lines))).toEqual({ operation: 'entry/before', replay: true })
})

it('two concurrent submissions of one reference share a single sequence number', async () => {
  const { scope } = await numbered('Parallel', true)
  const pair = await Promise.all([write(scope, 'Same'), write(scope, 'Same', operator)])
  expect(pair.map(r => r.replay).sort()).toEqual([false, true])
  expect(pair.map(r => r.journalNumber)).toEqual(['GJ/2026-01/0001', 'GJ/2026-01/0001'])
  expect((await write(scope, 'Next')).journalNumber).toBe('GJ/2026-01/0002')
})

it('two different references racing and retrying get consecutive unique numbers', async () => {
  const { scope } = await numbered('Racing references', true)
  const pair = await Promise.allSettled([write(scope, 'A'), write(scope, 'B', operator)])
  expect(pair.some(r => r.status === 'fulfilled')).toBe(true)
  const a = await write(scope, 'A')
  const b = await write(scope, 'B')
  expect([a.journalNumber, b.journalNumber].sort()).toEqual(['GJ/2026-01/0001', 'GJ/2026-01/0002'])
})

it('reviewers cannot configure numbering, change the ledger or read number records directly', async () => {
  const { scope } = await numbered('Number roles', true)
  await expect(set(scope.book, 'X', 1, reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(write(scope, 'Skipped', reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(reviewer.collection('journalNumbers').list()).rejects.toMatchObject({ status: 403 })
  await write(scope, 'Visible', operator)
  expect((await report(scope, reviewer)).journal[0]?.journalNumber).toBe('GJ/2026-01/0001')
})

it('closing blocks new numbers and permits a retry of the original request', async () => {
  const { scope } = await numbered('Closed series')
  const first = await write(scope, 'First')
  await close(scope, (await report(scope)).period.version)
  const before = await report(scope)
  expect(await write(scope, 'First')).toEqual({ ...first, replay: true })
  await expect(write(scope, 'Blocked')).rejects.toMatchObject({ status: 409 })
  await expect(reverse(scope, first.operation)).rejects.toMatchObject({ status: 409 })
  expect(await report(scope)).toEqual(before)
})

it('automatic supplier accounting stays outside the manual series', async () => {
  const { scope } = await numbered('Supplier')
  await posted(scope)
  const state = await report(scope)
  expect(state.journal.map(r => r.account).sort()).toEqual(['expense', 'inputVAT', 'payable'])
  expect(state.journal.every(r => !r.journalNumber)).toBe(true)
  expect((await write(scope, 'First')).journalNumber).toBe('GJ/2026-01/0001')
})

it('automatic receivables and output VAT keep the built-in accounts', async () => {
  const { scope } = await numbered('Sales')
  await sale(scope)
  const state = await report(scope)
  expect(state.journal.map(r => r.account).sort()).toEqual(['customer', 'outputVAT', 'revenue'])
  expect(state.journal.every(r => !r.journalNumber)).toBe(true)
  expect((await write(scope, 'First')).journalNumber).toBe('GJ/2026-01/0001')
})

it('a chart change while the entry form is open requires fresh review before a new post', async () => {
  const { scope, chart } = await numbered('Chart changed')
  const original = { ...scope, expectedChart: chart.id, lines, reference: 'First', kind: 'general', day: '2026-01-10' }
  await admin.action('postEntry', original)
  const next = await set(scope.book, 'GL', 1)
  await apply(scope, (await report(scope)).period.version, next.id)
  expect(await admin.action('postEntry', original)).toMatchObject({ replay: true, journalNumber: 'GJ/2026-01/0001' })
  await expect(admin.action('postEntry', { ...original, reference: 'Later' })).rejects.toMatchObject({ status: 409 })
  expect((await write(scope, 'Later')).journalNumber).toBe('GL/2026-01/0002')
})

it('an entry racing month close either receives a committed number or leaves nothing', async () => {
  const { scope } = await numbered('Close race')
  const version = (await report(scope)).period.version
  const pair = await Promise.allSettled([close(scope, version), write(scope, 'Race')])
  expect(pair.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const state = await report(scope)
  if (state.period.state === 'closed') expect(state.journal).toEqual([])
  else expect(state.journal.map(line => line.journalNumber)).toEqual(['GJ/2026-01/0001', 'GJ/2026-01/0001'])
})
