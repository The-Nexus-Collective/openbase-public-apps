import { beforeAll, describe, expect, it } from 'vitest'
import { learnAttributes, parseKinds } from '../shared/kinds'
import { admin, allowCaller, as, ask, CALLER, caller, people, unique } from './helpers'

beforeAll(allowCaller)

type Kind = { callerApp: string; kind: string; names: Record<string, string>; attributes: { key: string; names: Record<string, string>; type: string; values: { value: string; names: Record<string, string> }[] }[] }
const kindsOf = async () => (await admin.collection('kinds').list({ where: { callerApp: CALLER.id }, limit: 500 })) as unknown as Kind[]

describe('kinds of request, by name (OPEN-267 #23)', () => {
  it('[S40] a calling app names its kinds and their attributes in its languages; admins choose them by name', async () => {
    const week = unique('week')
    const leave = unique('leave')
    const named = await caller.action<{ kinds: number }>('describe', {
      kinds: [
        { kind: week, names: { en: 'Week with exceptions', de: 'Woche mit Ausnahmen' } },
        { kind: leave, names: { en: 'Holiday' } },
      ],
      attributes: [
        { key: 'workedHours', names: { en: 'Hours worked', de: 'Gearbeitete Stunden' }, type: 'number', kinds: [week] },
        { key: 'legalEntity', names: { en: 'Legal entity' }, type: 'word', kinds: [leave] },
      ],
      values: [{ attribute: 'legalEntity', value: 'legal-entity@1:gmbh', names: { en: 'Demo GmbH' } }],
    })
    expect(named).toEqual({ kinds: 2 })
    const kinds = await kindsOf()
    expect(kinds.find((k) => k.kind === week)).toMatchObject({ names: { de: 'Woche mit Ausnahmen' }, attributes: [{ key: 'workedHours', type: 'number', names: { de: 'Gearbeitete Stunden' } }] })
    expect(kinds.find((k) => k.kind === leave)?.attributes[0]?.values).toEqual([{ value: 'legal-entity@1:gmbh', names: { en: 'Demo GmbH' } }])
    // A request of a named kind keeps the names: attributes the app did not name are not added.
    await ask({ kind: week, attributes: { workedHours: 50, secret: 'x' } })
    expect((await kindsOf()).find((k) => k.kind === week)?.attributes.map((a) => a.key)).toEqual(['workedHours'])
    // Members read the kinds, to see what a policy covers.
    expect((await as('member').collection('kinds').list({ where: { callerApp: CALLER.id }, limit: 1 })).length).toBe(1)
  })

  it('[S40] a kind the app never named is learnt from its requests, by its word, with the attributes it carried', async () => {
    const kind = unique('expense')
    await ask({ kind, attributes: { amount: 1200, currency: 'EUR' } })
    const learnt = (await kindsOf()).find((k) => k.kind === kind)
    expect(learnt).toMatchObject({ names: {}, attributes: [{ key: 'amount', type: 'number' }, { key: 'currency', type: 'word' }] })
    // Naming it later gives it names and exactly the attributes named.
    await caller.action('describe', { kinds: [{ kind, names: { en: 'Expense' } }], attributes: [{ key: 'amount', names: { en: 'Amount' } }] })
    expect((await kindsOf()).find((k) => k.kind === kind)).toMatchObject({ names: { en: 'Expense' }, attributes: [{ key: 'amount', type: 'number', names: { en: 'Amount' } }] })
  })

  it('[S40] only an app calling as itself names kinds, and only with names in a language', async () => {
    await expect(as('employee').action('describe', { kinds: [] })).rejects.toMatchObject({ status: 403 })
    await expect(admin.action('describe', { kinds: [] })).rejects.toMatchObject({ status: 403 })
    await expect(caller.action('describe', { kinds: [{ kind: 'Not A Kind', names: { en: 'x' } }] })).rejects.toMatchObject({ status: 400 })
    await expect(caller.action('describe', { kinds: [{ kind: unique('kind'), names: {} }] })).rejects.toMatchObject({ status: 400 })
    expect(people.employee.id).toBeTruthy()
  })

  it('reads what an app names leniently and learns only new keys', () => {
    expect(parseKinds({ kinds: [{ kind: 'a', names: { en: 'A' } }], attributes: [{ key: 'n', names: { en: 'N' }, type: 'number' }], values: [{ attribute: 'n', value: 'x', names: { en: 'X' } }] })).toMatchObject({ ok: false })
    expect(parseKinds({ kinds: [{ kind: 'a', names: { en: 'A' } }, { kind: 'a', names: { en: 'A' } }] })).toMatchObject({ ok: false })
    expect(parseKinds({ kinds: [{ kind: 'a', names: { en: 'A' } }, { kind: 'b', names: { en: 'B' } }], attributes: [{ key: 'days', names: { en: 'Days' } }, { key: 'pay', names: { en: 'Pay' }, type: 'word', kinds: ['b'] }] })).toMatchObject({
      ok: true,
      value: [
        { kind: 'a', attributes: [{ key: 'days', type: 'number' }] },
        { kind: 'b', attributes: [{ key: 'days' }, { key: 'pay', type: 'word' }] },
      ],
    })
    const have = [{ key: 'days', names: { en: 'Days' }, type: 'number' as const, values: [] }]
    expect(learnAttributes(have, { days: 3 })).toBe(have)
    expect(learnAttributes(have, { days: 3, type: 'holiday' }).map((a) => [a.key, a.type])).toEqual([['days', 'number'], ['type', 'word']])
  })
})

describe('setting Approvals up', () => {
  it('[S41] an approval admin marks the setup done for everyone, and shows the checklist again; others may not', async () => {
    await expect(as('employee').action('finishSetup', { done: true })).rejects.toMatchObject({ status: 403 })
    expect(await admin.action('finishSetup', { done: true })).toEqual({ done: true })
    const [row] = (await as('member').collection('setup').list({ limit: 1 })) as { doneAt: string | null }[]
    expect(typeof row?.doneAt).toBe('string')
    expect(await admin.action('finishSetup', { done: false })).toEqual({ done: false })
  })
})
