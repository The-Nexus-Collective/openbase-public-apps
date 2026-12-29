import { fakeHolder } from '@openbase/app-sdk/testing'
import { expect, it } from 'vitest'
import { admin, approve, pln, post, register, report, setup, type Scope } from './support'

const originalName = 'Synthetic supply'
const directory = (name = originalName) =>
  fakeHolder('organization@1', {
    records: [
      { id: '00000000-0000-4000-8000-000000000001', name },
      { id: '00000000-0000-4000-8000-000000000002', name: originalName },
    ],
  }, admin)

async function invoice(scope: Scope, partner?: string) {
  const d = await approve(await register(scope, { partner, supplier: originalName }))
  await post(scope, d)
  return d
}
const note = (scope: Scope, original: string, partner?: string) =>
  register(scope, { partner, original, reference: 'Credit', supplier: originalName, net: pln('20'), vat: pln('4.60') })

it('[S22] a renamed organization keeps its invoice and can register and post its own credit', async () => {
  const { scope } = await setup('Renamed')
  const { refs } = await directory()
  const original = await invoice(scope, refs[0]!)
  const renamed = await directory('New name')
  expect(renamed.refs[0]).toBe(original.partner)
  const credit = await approve(await note(scope, original.id, renamed.refs[0]!))
  await post(scope, credit)
  expect(credit.supplier).toBe('New name')
  expect(await admin.collection('bills').get(original.id)).toEqual(original)
  expect((await report(scope)).trial.find(r => r.account === 'payable')?.closing).toBe('-98.40')
})

it('[S23] neither a namesake nor a manual name can claim a linked invoice', async () => {
  const { scope } = await setup('Namesake')
  const { refs } = await directory()
  const d = await invoice(scope, refs[0]!)
  await expect(note(scope, d.id, refs[1]!)).rejects.toMatchObject({ code: 'invalid' })
  await expect(note(scope, d.id)).rejects.toMatchObject({ code: 'invalid' })
  expect((await report(scope)).bills).toHaveLength(1)
})

it('a linked supplier cannot claim a manually entered invoice', async () => {
  const { scope } = await setup('Manual')
  const { refs } = await directory()
  const d = await invoice(scope)
  await expect(note(scope, d.id, refs[0]!)).rejects.toMatchObject({ code: 'invalid' })
  expect((await report(scope)).bills).toHaveLength(1)
})

it('[S24] one linked reference and number stay unique across a rename', async () => {
  const { scope } = await setup('Unique')
  const { refs } = await directory()
  const d = await invoice(scope, refs[0]!)
  const renamed = await directory('Other name')
  await expect(register(scope, { partner: renamed.refs[0], reference: ' inv-01 ' })).rejects.toMatchObject({ status: 409 })
  expect(await admin.collection('bills').get(d.id)).toEqual(d)
})

it('two namesakes can each issue the same number in one company', async () => {
  const { scope } = await setup('Two suppliers')
  const { refs } = await directory()
  const first = await register(scope, { partner: refs[0] })
  const second = await register(scope, { partner: refs[1] })
  expect(second.supplier).toBe(first.supplier)
  expect(second.identity).not.toBe(first.identity)
})

it('the same linked number is independent in two books and a credit cannot cross books', async () => {
  const a = await setup('First company')
  const b = await setup('Second company')
  const { refs } = await directory()
  const d = await invoice(a.scope, refs[0]!)
  const other = await register(b.scope, { partner: refs[0] })
  expect(other.identity).toBe(d.identity)
  await expect(note(b.scope, d.id, refs[0]!)).rejects.toMatchObject({ code: 'invalid' })
})

it('only one concurrent registration wins for a linked supplier and normalized number', async () => {
  const { scope } = await setup('Concurrent')
  const { refs } = await directory()
  const results = await Promise.allSettled([
    register(scope, { partner: refs[0] }), register(scope, { partner: refs[0], reference: ' inv-01 ' }),
  ])
  expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect((await report(scope)).bills).toHaveLength(1)
})

it('manual and linked registrations remain independent even with identical names and numbers', async () => {
  const { scope } = await setup('Independent suppliers')
  const { refs } = await directory()
  const manual = await register(scope, { supplier: originalName })
  const linked = await register(scope, { partner: refs[0] })
  expect(manual.identity).toBe(JSON.stringify([originalName.toLowerCase(), 'inv-01']))
  expect(linked.identity).toBe(JSON.stringify(['organization', refs[0], 'inv-01']))
})

it('a number contained inside another reference is still a different document', async () => {
  const { scope } = await setup('Number boundaries')
  const { refs } = await directory()
  await register(scope, { partner: refs[0], reference: '100%_A-01' })
  await register(scope, { partner: refs[0], reference: 'A-01' })
  await expect(register(scope, { partner: refs[0], reference: ' 100%_a-01 ' })).rejects.toMatchObject({ status: 409 })
  expect((await report(scope)).bills).toHaveLength(2)
})
