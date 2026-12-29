import { expect, it } from 'vitest'
import type { Period } from '../openbase.app'
import type { ChartVersion } from '../shared/chart-preview'
import { admin, close, cr, dr, entry, operator, report, reverse, reviewer, setup, type Scope } from './support'

type Revision = { id: string; revision: number }
const csv = 'id,code,name,name@pl\nx,001,Land,Grunty'
const lines = [dr('account/001', '50.23'), cr('bank', '50.23')]
const get = (book: string) => admin.action<ChartVersion>('companyChart', { book })
const save = (book: string, revision = 0, text = csv) => admin.action<Revision>('saveChart', { book, revision, csv: text })
const group = (book: string, revision: number, code: string, name: string, parent = '', create = true) =>
  admin.action<Revision>('setAccountGroup', { book, revision, code, name, parent, create })
const edit = (book: string, revision: number, active = true, group = '') =>
  admin.action<Revision>('changeAccount', { book, revision, code: '001', name: 'Plots', namePl: 'Działki', active, group })
const apply = (scope: Scope, version: number, chart: Revision) =>
  admin.action('applyChart', { ...scope, version, chart: chart.id })

it('[S47] group paths and bilingual names stay on the original journal lines after an edit', async () => {
  const { p, scope } = await setup('Group edits')
  const { book } = scope
  await save(book)
  await group(book, 1, '01', 'Assets')
  await group(book, 2, '02', 'Fixed', '01')
  await apply(scope, p.version, await edit(book, 3, true, '02'))
  await entry(scope, 'First', lines)
  const before = await report(scope)
  expect(before.accounts[0]?.path).toBe('Assets / Fixed')
  const moved = await group(book, 4, '02', 'Real estate', '', false)
  await apply(scope, before.period.version, moved)
  await entry(scope, 'Later', lines)
  const after = await report(scope)
  const rest = await report(scope, admin, after.size)
  const labels = [...after.journal, ...rest.journal].filter(l => l.postedAccount).map(l => l.postedAccount)
  expect(labels).toContainEqual({ code: '001', name: 'Plots', namePl: 'Działki', path: 'Assets / Fixed' })
  expect(labels).toContainEqual({ code: '001', name: 'Plots', namePl: 'Działki', path: 'Real estate' })
  expect(after.trial.find(r => r.account === 'account/001')?.closing).toBe('100.46')
})

it('[S48] a missing parent, self-reference and indirect cycle are refused intact', async () => {
  const { scope: { book } } = await setup('Cycle')
  await group(book, 0, '01', 'Parent')
  await group(book, 1, '02', 'Child', '01')
  const before = await get(book)
  await expect(group(book, 2, '03', 'Missing', 'across')).rejects.toMatchObject({ status: 400 })
  await expect(group(book, 2, '01', 'Cycle', '01', false)).rejects.toMatchObject({ status: 400 })
  await expect(group(book, 2, '01', 'Cycle', '02', false)).rejects.toMatchObject({ status: 400 })
  await expect(group(book, 2, '02', 'Overwrite')).rejects.toMatchObject({ status: 400 })
  expect(await get(book)).toEqual(before)
})

it('[S49] an inactive account rejects new entries while preserving original labels, retries and reversal', async () => {
  const { p, scope } = await setup('Inactive')
  await apply(scope, p.version, await save(scope.book))
  const original = await entry(scope, 'First', lines)
  const version = (await report(scope)).period.version
  const next = await edit(scope.book, 1, false)
  await apply(scope, version, next)
  await expect(entry(scope, 'Second', lines)).rejects.toMatchObject({ status: 400 })
  expect(await entry(scope, 'First', lines)).toMatchObject({ replay: true })
  const before = await report(scope)
  expect(before.accounts[0]).toMatchObject({ name: 'Plots', inactive: true })
  expect(before.journal.find(l => l.postedAccount)?.postedAccount).toEqual({ code: '001', name: 'Land', namePl: 'Grunty' })
  expect(before.trial.find(r => r.account === 'account/001')?.closing).toBe('50.23')
  await reverse(scope, original.operation)
  const after = await report(scope)
  expect(after.trial.find(r => r.account === 'account/001')?.closing).toBe('0.00')
  expect(after.journal.find(l => l.reversal && l.postedAccount)?.postedAccount?.name).toBe('Land')
})

it('only a new revision can reactivate an account, and a repeated import preserves all overrides', async () => {
  const { scope, p } = await setup('Reactivate')
  await save(scope.book)
  const disabled = await edit(scope.book, 1, false)
  expect(await edit(scope.book, 1, false)).toEqual(disabled)
  expect(await save(scope.book)).toEqual(disabled)
  await apply(scope, p.version, disabled)
  const enabled = await edit(scope.book, 2)
  await expect(entry(scope, 'First', lines)).rejects.toMatchObject({ status: 400 })
  await apply(scope, (await report(scope)).period.version, enabled)
  await entry(scope, 'First', lines)
  expect((await get(scope.book)).accounts[0]).toMatchObject({ name: 'Plots', externalId: 'x', inactive: false })
})

it('a later rename cannot change the prior closed month or its balances', async () => {
  const { p, scope } = await setup('Rename after closing')
  await apply(scope, p.version, await save(scope.book))
  await entry(scope, 'Jan', lines)
  await close(scope, (await report(scope)).period.version)
  const closed = await report(scope)
  const feb = await admin.action<Period>('openPeriod', { book: scope.book, month: '2026-02' })
  const next = await edit(scope.book, 1)
  await expect(apply(scope, closed.period.version, next)).rejects.toMatchObject({ status: 409 })
  const later = { book: scope.book, period: feb.id }
  await apply(later, feb.version, next)
  expect((await report(later)).accounts[0]?.name).toBe('Plots')
  expect(await report(scope)).toEqual(closed)
})

it('group and account settings cannot leak across companies or bypass operator access', async () => {
  const a = (await setup('Settings A', true)).scope
  const b = (await setup('Settings B')).scope
  await save(a.book)
  await save(b.book)
  await group(a.book, 1, 'A', 'Company A')
  await expect(edit(b.book, 1, true, 'A')).rejects.toMatchObject({ status: 400 })
  const base = { book: a.book, revision: 2, code: '001', name: 'New' }
  const input = { ...base, active: true }
  await expect(reviewer.action('changeAccount', input)).rejects.toMatchObject({ status: 403 })
  await expect(reviewer.action('setAccountGroup', { ...base, create: true })).rejects.toMatchObject({ status: 403 })
  await expect(operator.action('changeAccount', { ...input, book: b.book })).rejects.toMatchObject({ status: 403 })
  await operator.action('changeAccount', input)
  expect((await get(b.book)).accounts[0]?.name).toBe('Land')
})

it('racing chart edits require a fresh revision and a group survives a later import', async () => {
  const { scope: { book } } = await setup('Racing settings')
  await save(book)
  const pair = await Promise.allSettled([group(book, 1, 'G', 'Group'), group(book, 1, 'H', 'Another')])
  expect(pair.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  await expect(edit(book, 1)).rejects.toMatchObject({ status: 409 })
  const before = await get(book)
  await save(book, 2, 'id,code,name\ny,002,Other')
  expect((await get(book)).groups).toEqual(before.groups)
})

it('account codes with punctuation cannot hide a different posting on retry', async () => {
  const { scope, p } = await setup('Text identity')
  const text = 'id,code,name\nx,a,One\ny,a=1.00|account/b,Two\nz,c,Three\nw,b=1.00|account/c,Four'
  await apply(scope, p.version, await save(scope.book, 0, text))
  const debit = (code: string) => dr('account/' + code, '1')
  const first = [debit('a=1.00|account/b'), debit('c'), cr('bank', '2')]
  const changed = [debit('a'), debit('b=1.00|account/c'), cr('bank', '2')]
  await entry(scope, 'Doc', first)
  await expect(entry(scope, 'Doc', changed)).rejects.toMatchObject({ status: 409 })
  expect(await entry(scope, 'Doc', [...first].reverse())).toMatchObject({ replay: true })
})
