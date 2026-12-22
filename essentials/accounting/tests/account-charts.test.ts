import { expect, it } from 'vitest'
import type { Period } from '../openbase.app'
import type { ChartVersion } from '../shared/chart-preview'
import { admin, close, cr, dr, entry, operator, report, reviewer, setup, type Scope } from './support'

const sample = 'id,code,name,name@pl\nsource-1,001.010,Land,Grunty'
const other = 'id,code,name\nsource-2,001.020,Equipment'
const chart = (book: string, client = admin) => client.action<ChartVersion>('companyChart', { book })
const save = (book: string, csv = sample, revision = 0, client = admin) =>
  client.action<{id: string; revision: number; added: number}>('saveChart', { book, csv, revision })
const apply = (scope: Scope, version: number, id: string, client = admin) =>
  client.action<{replay: boolean}>('applyChart', { ...scope, version, chart: id })
const lines = [dr('account/001.010', '50.23'), cr('bank', '50.23')]

it('[S43] stores leading zeroes, source identifiers and both names and treats retries as unchanged', async () => {
  const { scope } = await setup('Chart identity')
  const baseline = await save(scope.book)
  expect(baseline).toMatchObject({ added: 1, revision: 1 })
  expect(await save(scope.book)).toEqual({ ...baseline, added: 0 })
  expect((await chart(scope.book)).accounts).toMatchObject([
    { externalId: 'source-1', code: '001.010', name: 'Land', namePl: 'Grunty' },
  ])
})

it('[S44] rejects both ambiguous Polish source rows together with the rest of the batch', async () => {
  const { scope } = await setup('Polish duplicate')
  const csv = sample + '\nchart01000200,01.000.200,Buildings,Budynki\nchart01000200,01.000.200,Machinery,Maszyny'
  await expect(save(scope.book, csv)).rejects.toMatchObject({ status: 400 })
  expect((await chart(scope.book)).accounts).toEqual([])
})

it('refuses code, external ID and name replacements including a mixed batch', async () => {
  const { scope } = await setup('No overwrite')
  await save(scope.book)
  const before = await chart(scope.book)
  await expect(save(scope.book, other + '\nnew-id,001.010,New', 1)).rejects.toMatchObject({ status: 400 })
  await expect(save(scope.book, sample.replace('001.010', '001.011'), 1)).rejects.toMatchObject({ status: 400 })
  await expect(save(scope.book, sample.replace('Land', 'Replacement'), 1)).rejects.toMatchObject({ status: 400 })
  expect(await chart(scope.book)).toEqual(before)
})

it('[S45] manual entries require an active chart in this exact month', async () => {
  const { scope, p } = await setup('Chart entry')
  const version = await save(scope.book)
  await expect(entry(scope, 'Before', lines)).rejects.toMatchObject({ status: 400 })
  expect(await apply(scope, p.version, version.id)).toMatchObject({ replay: false })
  expect(await apply(scope, p.version, version.id)).toMatchObject({ replay: true })
  await entry(scope, 'Asset', lines)
  const state = await report(scope)
  expect(state.trial.find(t => t.account === 'account/001.010')?.closing).toBe('50.23')
  expect(state.accounts).toEqual([{ code: '001.010', name: 'Land', namePl: 'Grunty' }])
})

it('[S46] a later version in another month preserves the closed report exactly', async () => {
  const { scope, p } = await setup('Closed chart')
  await apply(scope, p.version, (await save(scope.book)).id)
  await entry(scope, 'Opening', lines)
  await close(scope, (await report(scope)).period.version)
  const before = await report(scope)
  const next = await save(scope.book, other, 1)
  await expect(apply(scope, before.period.version, next.id)).rejects.toMatchObject({ status: 409 })
  const feb = await admin.action<Period>('openPeriod', { book: scope.book, month: '2026-02' })
  const later = { book: scope.book, period: feb.id }
  await apply(later, feb.version, next.id)
  expect((await report(later)).accounts).toHaveLength(2)
  expect(await report(scope)).toEqual(before)
})

it('different companies can use the same local code without sharing settings', async () => {
  const a = await setup('Chart A', true)
  const b = await setup('Chart B')
  const first = await save(a.scope.book, sample, 0, operator)
  const second = await save(b.scope.book, sample.replace('Land', 'Capital'))
  await expect(apply(a.scope, a.p.version, second.id)).rejects.toMatchObject({ status: 409 })
  await expect(chart(b.scope.book, operator)).rejects.toMatchObject({ status: 403 })
  await apply(a.scope, a.p.version, first.id, operator)
  expect((await report(a.scope)).accounts[0]?.name).toBe('Land')
  expect((await chart(b.scope.book)).accounts[0]?.name).toBe('Capital')
})

it('[S52] reviewers cannot change a chart or set the accounting period directly', async () => {
  const { scope, p } = await setup('Chart permission', true)
  const first = await save(scope.book)
  expect((await chart(scope.book, reviewer)).revision).toBe(1)
  await expect(save(scope.book, other, 1, reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(apply(scope, p.version, first.id, reviewer)).rejects.toMatchObject({ status: 403 })
  await expect(reviewer.collection('periods').transition(scope.period, 'configure', {
    expectedVersion: p.version, data: { accountChart: first.id },
  })).rejects.toMatchObject({ status: 403 })
  await expect(admin.collection('accountCharts').list()).rejects.toMatchObject({ status: 403 })
})

it('concurrent saves cannot both claim the next revision or overwrite a stale preview', async () => {
  const { scope } = await setup('Racing charts')
  const pair = await Promise.allSettled([save(scope.book), save(scope.book, other)])
  expect(pair.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const current = await chart(scope.book)
  expect(current.accounts).toHaveLength(1)
  await expect(save(scope.book, 'id,code,name\nc,003,Third', 0)).rejects.toMatchObject({ status: 409 })
  expect(await chart(scope.book)).toEqual(current)
})

it('a full-size synthetic chart keeps the last code and optional source settings', async () => {
  const { scope, p } = await setup('Chart volume')
  const rows = Array.from({ length: 238 }, (_, i) => {
    const code = String(i + 1).padStart(6, '0')
    return ['src-' + code, code, 'Synthetic inventory ' + code, 'Zapasy ' + code, 'asset_current', '', 'True', 'False'].join(',')
  })
  const csv = ['id,code,name,name@pl,account_type,tag_ids,reconcile,non_trade', ...rows].join('\n')
  const imported = await save(scope.book, csv)
  expect(imported.added).toBe(238)
  await apply(scope, p.version, imported.id)
  await entry(scope, 'Inventory', [dr('account/000238', '10'), cr('bank', '10')])
  const active = await report(scope)
  expect(active.accounts.at(-1)).toMatchObject({ code: '000238', namePl: 'Zapasy 000238' })
  expect(active.trial.find(t => t.account === 'account/000238')?.closing).toBe('10.00')
})

it('closing and activating a chart cannot both change the same version', async () => {
  const { scope, p } = await setup('Chart close race')
  const baseline = await save(scope.book)
  const results = await Promise.allSettled([close(scope, p.version), apply(scope, p.version, baseline.id)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const state = await report(scope)
  expect(state.accounts.length).toBe(state.period.state === 'closed' ? 0 : 1)
  expect(state.journal).toEqual([])
})
