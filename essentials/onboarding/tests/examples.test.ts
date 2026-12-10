import { describe, expect, it } from 'vitest'
import { as, day, hr, hrCore, people, settle } from './helpers'

type Problem = { code: string; template?: string }
type StepView = { key: string; state: string; people: string[] }

describe('the example template (§1.4)', () => {
  it('[S63] HR adds the example office onboarding: its steps in every language, a template without rules that the setup check finds complete', async () => {
    await expect(as('manager').action('seedExamples', {})).rejects.toMatchObject({ status: 403 })
    const first = await hr.action<{ template: string; steps: number }>('seedExamples', {})
    const again = await hr.action<{ template: string }>('seedExamples', {})
    expect(again.template).toBe(first.template)
    const template = await hr.collection('templates').get(first.template)
    expect(template).toMatchObject({ rules: [], name: { en: 'Office onboarding (example)', de: 'Onboarding im Büro (Beispiel)' } })
    expect((template!.steps as unknown[]).length).toBe(first.steps)
    const problems = (await hr.action<{ problems: Problem[] }>('setupCheck', {})).problems.filter((p) => p.template === first.template)
    expect(problems).toEqual([])
  })

  it('[S63] the example office onboarding starts runs only when HR picks it', async () => {
    const first = await hr.action<{ template: string; steps: number }>('seedExamples', {})
    const core = await hrCore([{ start: day(25), country: 'NL' }])
    await settle()
    expect(await hr.collection('runs').list({ where: { employment: core.refs[0]! }, limit: 1 })).toEqual([])
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template: first.template })
    await hr.action('setRunPeople', { run, buddy: people.colleague.id, mentor: null })
    await settle()
    const steps = (await hr.action<{ steps: StepView[] }>('getRun', { run })).steps
    expect(steps.map((s) => s.key)).toEqual(['guest', 'welcome', 'file', 'profile', 'accounts', 'hardware', 'itMail', 'workplace', 'firstDay', 'buddy', 'feedback'])
    expect(steps.find((s) => s.key === 'buddy')!.people).toEqual([people.colleague.id])
  })
})
