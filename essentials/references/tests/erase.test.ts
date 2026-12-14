import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { staleManagers } from '../server/events'
import { hr, hrCore, settle, type Ref } from './helpers'

type Listed = { items: (Ref & { employment: string })[] }

describe('erasure keeps nothing of the person (OPEN-295)', () => {
  it('[S30] HR Core erasing someone who never had a reference takes the manager References remembered for them too', async () => {
    const core = await hrCore([{ exit: null }])
    // References remembers the employment's manager, to suggest an interim reference when it changes (O26).
    await core.employments.raise('changed', core.refs[0]!)
    await settle()
    await core.employees.raise('erased', core.person)
    await settle()
    // Nothing of the employment is left: a change heard afterwards is new to References and suggests nothing.
    const moved = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, manager: core.colleague }] })
    await moved.raise('changed', moved.refs[0]!)
    await settle()
    const listed: Listed = await hr.action('listReferences', {})
    expect(listed.items.filter((r) => r.employment === moved.refs[0])).toEqual([])
  })

  it('[S30] which remembered managers go: the person’s, those of their references’ employments, and rows from before whose employment HR Core no longer shares', () => {
    const seen = [
      { id: 'mine', employment: 'e-1', employee: 'p-1' },
      { id: 'theirs', employment: 'e-2', employee: 'p-2' },
      { id: 'referenced', employment: 'e-3', employee: null },
      { id: 'old-gone', employment: 'e-4', employee: null },
      { id: 'old-running', employment: 'e-5', employee: null },
    ]
    expect(staleManagers(seen, 'p-1', new Set(['e-3']), new Set(['e-2', 'e-5'])).map((m) => m.id)).toEqual(['mine', 'referenced', 'old-gone'])
    // Without knowing what HR Core shares, a row from before stays.
    expect(staleManagers(seen, 'p-1', new Set(), null).map((m) => m.id)).toEqual(['mine'])
  })

  it('[S9] HR Core reducing and erasing a person at the same moment removes their references once; no trigger run fails', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }])
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    const since = new Date().toISOString()
    await Promise.all([core.employees.raise('reduced', core.person), core.employees.raise('erased', core.person)])
    await settle()
    expect(await hr.collection('references').get(id)).toBeNull()
    const failed = (await hr.triggers.runs({ limit: 200 })).filter((r) => r.createdAt >= since && r.status === 'failed')
    expect(failed.map((r) => ({ trigger: r.trigger, error: r.error }))).toEqual([])
  })
})
