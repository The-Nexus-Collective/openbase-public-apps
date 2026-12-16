import { describe, expect, it } from 'vitest'
import { plPack } from '../rules/pl/pack'
import { strings } from '../shared/strings'
import { as, day, hr, hrCore, people } from './helpers'

type Step = { id: string; key: string; legal: string | null; blocks: boolean }
type Detail = { run: { id: string; history: { step: string; what: string; reason: string | null; by: string | null }[] }; steps: Step[] }

async function polishRun() {
  const core = await hrCore([{ exit: day(60), country: 'PL', more: { exitMode: 'notice-by-employer', exitLegalBasis: 'art. 30 § 1 pkt 2 KP', contractKind: 'indefinite', startDate: '2020-01-01' } }])
  const { template } = await hr.action<{ template: string }>('seedCountryPack', { country: 'PL' })
  await hr.action('startOffboarding', { employment: core.refs[0]!, template })
  const [run] = await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })
  return hr.action<Detail>('getRun', { run: run!.id })
}

describe('what the legal check against sources found (OPEN-286)', () => {
  it('[S73] HR stops a legal step blocking "Dismissal sent" only with a reason; the run keeps the change in its history for HR (O10)', async () => {
    const d = await polishRun()
    const notice = d.steps.find((s) => s.legal === 'pl.OP19.notice')!
    await hr.action('editRunStep', { step: notice.id, blocks: true })
    await expect(hr.action('editRunStep', { step: notice.id, blocks: false })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('reason')] })
    await expect(as('manager').action('editRunStep', { step: notice.id, blocks: false, reason: 'x' })).rejects.toMatchObject({ status: 403 })
    await hr.action('editRunStep', { step: notice.id, blocks: false, reason: 'Notice handed over in person, scan follows' })
    const after = await hr.action<Detail>('getRun', { run: d.run.id })
    expect(after.steps.find((s) => s.id === notice.id)).toMatchObject({ blocks: false })
    expect(after.run.history.map((e) => [e.what, e.reason, e.by])).toEqual([
      ['blocksOn', null, people.admin.id],
      ['blocksOff', 'Notice handed over in person, scan follows', people.admin.id],
    ])
  })

  it('[S74] a Polish reference step writes the optional opinia here and never asks HR References (OP31)', async () => {
    const d = await polishRun()
    const step = d.steps.find((s) => s.key === 'common-reference')!
    await expect(hr.action('askReference', { step: step.id })).rejects.toMatchObject({ status: 400 })
    expect((await hr.action<{ step: { germanReference: boolean } }>('getStep', { step: step.id })).step.germanReference).toBe(false)
  })

  it('[S75] the Polish work certificate carries the employer’s NIP or REGON, the art. 186⁸ § 1 pkt 2 protection and the user employers (OP24, § 2 [SW])', () => {
    const doc = plPack.documents.find((x) => x.kind === 'pl.workCertificate')!
    const keys = doc.fields.map((f) => f.key)
    expect(doc.fields.find((f) => f.key === 'employerId')).toMatchObject({ required: true, source: { from: 'hr' } })
    expect(keys.indexOf('employerId')).toBe(keys.indexOf('employer') + 1)
    expect(keys.indexOf('userEmployers')).toBe(keys.indexOf('posts') + 1)
    expect(keys.indexOf('protection1868')).toBeLessThan(keys.indexOf('childcare188'))
    for (const lang of ['en', 'de', 'pl', 'nb'] as const) for (const k of ['employerId', 'userEmployers', 'protection1868']) expect(strings.for(lang)(`docField_${k}` as never), `${lang} ${k}`).not.toBe(`docField_${k}`)
    expect(strings.for('pl')('docField_protection1868' as never)).toContain('186⁸ § 1 pkt 2')
  })
})
