import type { PlatformBinding } from '@openbase/app-sdk/server'
import { expect, it } from 'vitest'
import worker from '../server'
import { pln } from '../shared/accounting'

const scope = { book: 'company-a', period: 'january' }
const first = 'organization@1/fixture/one'
const second = 'organization@1/fixture/two'
const supplier = 'Synthetic Supplier'
type Party = { supplier: string; partner?: string }
const linked = { supplier, partner: first }
const manual = { supplier }
const amounts = { net: pln(2000n), vat: pln(460n) }

// Exercise both actions independently so a previously approved bad link reaches the posting check.
function creditCase(invoice: Party, credit: Party, book = scope.book) {
  const original = Object.freeze({
    ...scope, book, ...invoice, id: 'invoice', state: 'locked', reference: 'INV-1', day: '2026-01-03',
    net: pln(10000n), vat: pln(2300n),
  })
  const note = { ...scope, ...amounts, ...credit, reference: 'CN-1', original: original.id, day: '2026-01-04' }
  const writes: unknown[] = []
  const platform: PlatformBinding = {
    async call(op, value) {
      const args = value as { id: string; ref: string; collection: string; data: unknown; where: { source?: string } }
      const ok = (result: unknown) => ({ ok: true as const, result })
      switch (op) {
        case 'os.people': return ok({ items: [] })
        case 'os.formats.get':
          return ok(args.ref === first || args.ref === second
            ? { format: 'organization@1', ref: args.ref, name: credit.supplier || null }
            : null)
        case 'db.get':
          if (args.collection === 'books') return ok({ id: scope.book, operators: ['operator'] })
          if (args.collection === 'periods') return ok({ id: scope.period, book: scope.book, month: '2026-01', state: 'open', version: 3 })
          if (args.collection === 'bills' && args.id === original.id) return ok(original)
          if (args.collection === 'bills' && args.id === 'note') return ok({ ...note, id: 'note', state: 'locked' })
          break
        case 'db.count': return ok({ count: args.collection === 'approvals' ? 1 : 0 })
        case 'db.list': return ok({ items: [] })
        case 'db.balance': return ok({ items: args.where.source === original.id ? [{ group: { reversal: false } }] : [] })
        case 'db.insert':
        case 'db.transition':
          writes.push(args)
          return ok(args.data ?? {})
      }
      throw new Error('Unexpected fixture call ' + op)
    },
  }

  function run(action: string, input: unknown) {
    const request = new Request('https://accounting.invalid/api/actions/' + action, {
      method: 'POST',
      headers: { 'x-openbase-context': btoa(JSON.stringify({ userId: 'operator', role: 'member', env: 'test-credit' })) },
      body: JSON.stringify(input),
    })
    return worker.fetch(request, { PLATFORM: platform })
  }
  return {
    register: (displayName = note.supplier) => run('registerBill', { ...note, supplier: displayName }),
    post: () => run('postBill', { ...scope, source: 'note' }),
    writes, original,
  }
}

async function refused(test: ReturnType<typeof creditCase>) {
  const registration = await test.register()
  const posting = await test.post()
  expect([registration.status, posting.status]).toEqual([400, 400])
  expect(test.writes).toEqual([])
}

it('rejects a namesake organization with a different reference at registration and posting', async () => {
  await refused(creditCase(linked, { supplier, partner: second }))
})

it('accepts a renamed organization by reference and preserves the historical invoice name', async () => {
  const renamed = { ...linked, supplier: 'Renamed Synthetic Supplier' }
  const test = creditCase(linked, renamed)
  const registration = await test.register(supplier)
  const posting = await test.post()
  expect([registration.status, posting.status]).toEqual([200, 200])
  expect(test.writes).toMatchObject([
    { collection: 'bills', data: { ...renamed, original: 'invoice' } },
    { collection: 'periods', name: 'book' },
  ])
  expect(test.original.supplier).toBe(supplier)
})

it('rejects a manual credit against a linked invoice even with its exact historical name', async () => {
  await refused(creditCase(linked, manual))
})

it('rejects a linked credit against a manual invoice with the same name', async () => {
  await refused(creditCase(manual, linked))
})

it('does not use a supplied name when the organization cannot be resolved', async () => {
  await refused(creditCase(linked, { supplier, partner: 'organization@1/fixture/missing' }))
})

it('does not replace an unavailable linked name with text provided by the caller', async () => {
  const test = creditCase(linked, { ...linked, supplier: '' })
  expect((await test.register(supplier)).status).toBe(400)
  expect(test.writes).toEqual([])
})

it('keeps credits between two matching manual suppliers working', async () => {
  const test = creditCase(manual, manual)
  expect((await test.register('  Synthetic   Supplier ')).status).toBe(200)
  expect((await test.post()).status).toBe(200)
  expect(test.writes).toHaveLength(2)
})

it('rejects a different manual supplier at both checks', async () => {
  await refused(creditCase(manual, { supplier: 'Other Supplier' }))
})

it('rejects an invoice from another company even with matching organization and period', async () => {
  await refused(creditCase(linked, linked, 'company-b'))
})
