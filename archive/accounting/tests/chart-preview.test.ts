import { expect, it } from 'vitest'
import { previewChart } from '../shared/chart-preview'

const header = 'id,code,name'
const original = header + '\na,001,Land\nb,002,Bank'
const snapshots = new Map([['A', original]])

function check(text: string, company = 'A', current: ReadonlyMap<string, string> = new Map()) {
  const result = previewChart(company, text, current)
  if ('error' in result) throw new Error(result.error)
  return result
}

it('retains both meanings of the Polish collision and blocks both source rows on both keys', () => {
  const csv = [
    '"id","name","code","account_type","name@pl"',
    '"chart01000100","Land","01.000.100","asset_fixed","Grunty"',
    '"chart01000200","Buildings, premises","01.000.200","asset_fixed","Budynki"',
    '"chart01000200","Machinery","01.000.200","asset_fixed","Maszyny"',
  ].join('\r\n')
  const result = check(csv)
  expect(result).toMatchObject({ added: 1, blocked: 2, unchanged: 0 })
  const conflicts = result.rows.filter(row => row.status === 'blockedAccount')
  expect(conflicts.map(row => [row.line, row.namePl])).toEqual([[3, 'Budynki'], [4, 'Maszyny']])
  for (const row of conflicts) {
    expect(row).toMatchObject({
      externalId: 'chart01000200', code: '01.000.200', issues: ['duplicateCode', 'duplicateExternalId'],
    })
  }
})

it('blocks all occurrences of a repeated code, even when the IDs differ', () => {
  const { rows } = check(header + '\na,01,Land\nb, 01 ,Bank\nc,01,Equipment')
  expect(rows.map(row => row.issues)).toEqual([['duplicateCode'], ['duplicateCode'], ['duplicateCode']])
})

it('blocks each repeated external ID independently of the account code', () => {
  const { rows } = check(header + '\na,01,Land\n a ,02,Bank')
  expect(rows.map(row => row.issues)).toEqual([['duplicateExternalId'], ['duplicateExternalId']])
})

it('does not silently collapse even identical duplicate records', () => {
  const { rows } = check(header + '\na,001,Land\na,001,Land', 'A', snapshots)
  expect(rows.map(row => row.status)).toEqual(['blockedAccount', 'blockedAccount'])
})

it('distinguishes leading zeroes, reads a BOM and keeps spreadsheet row numbers', () => {
  const csv = '\uFEFFcode;name;id\n01;"Land ""A""";a\n\n1;Bank;b'
  const { rows } = check(csv)
  expect(rows.map(row => [row.line, row.code, row.name, row.issues])).toEqual([
    [2, '01', 'Land "A"', []], [4, '1', 'Bank', []],
  ])
})

it('isolates identical codes and external IDs between companies', () => {
  const csv = header + '\na,001,Bank'
  const current = new Map([...snapshots, ['B', csv] as const])
  expect(check(csv, 'A', current).rows[0]?.issues).toEqual(['changedAccount'])
  expect(check(csv, 'B', current)).toMatchObject({ book: 'B', unchanged: 1, blocked: 0 })
  expect(check(csv, 'C', current)).toMatchObject({ book: 'C', added: 1, blocked: 0 })
})

it('a repeated chart is unchanged even if the rows and columns are reordered', () => {
  const csv = 'code,id,name\n002,b,Bank\n001,a,Land'
  expect(check(csv, 'A', snapshots)).toMatchObject({ added: 0, unchanged: 2, blocked: 0 })
})

it('reports a reused code and a remapped ID without replacing either account', () => {
  const changes = header + '\nc,001,Machinery\nb,003,New bank'
  const { rows } = check(changes, 'A', snapshots)
  expect(rows.map(row => row.issues)).toEqual([['codeTaken'], ['externalIdTaken']])
  expect(snapshots.get('A')).toBe(original)
})

it('shows both conflicts if the code and ID point to different existing accounts', () => {
  const { rows } = check(header + '\nb,001,Bank', 'A', snapshots)
  expect(rows[0]?.issues).toEqual(['codeTaken', 'externalIdTaken'])
})

it('requires explicit review of accounting type changes under the same two keys', () => {
  const before = header + ',account_type\na,001,Land,asset_fixed'
  const after = before.replace('asset_fixed', 'expense')
  expect(check(after, 'A', new Map([['A', before]])).rows[0]?.issues).toEqual(['changedAccount'])
})

it('rejects an ambiguous comparison chart instead of choosing a winner', () => {
  const ambiguous = new Map([['A', original + '\nc,001,Other']])
  expect(previewChart('A', original, ambiguous)).toEqual({ book: 'A', error: 'invalidBaseline' })
})

it('retains a malformed row for review and flags its duplicate key on the other row too', () => {
  const { rows } = check(header + '\n,001,Incomplete\nb,001,Bank\nc,003')
  expect(rows.map(row => row.issues)).toEqual([['invalidAccount', 'duplicateCode'], ['duplicateCode'], ['invalidAccount']])
})

it('rejects missing or ambiguous headers, scope overrides and truncated CSV', () => {
  for (const csv of ['', header, 'id,name\na,Land', header + ',id\na,01,Land,b', header + ',book\na,01,Land,B',
    header + '\na,01,"Land\nb,02,Bank']) {
    expect(previewChart('A', csv)).toEqual({ book: 'A', error: 'invalidChart' })
  }
})
