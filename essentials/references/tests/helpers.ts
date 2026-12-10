import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

export async function settle(): Promise<void> {
  const res = await hr.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

type Job = { exit?: string | null; relationship?: string; manager?: 'manager' | 'colleague'; description?: string }

/**
 * HR Core as fake holders: a German legal entity, the person (the employee persona), two possible managers and the
 * employments. With `line`, the manager works as Head of Engineering under the colleague, Managing Director (Z4).
 */
export async function hrCore(jobs: Job[], answers: Record<string, unknown> = {}, line = false, country: string | null = 'DE') {
  const { fakeHolder } = await import('@openbase/app-sdk/testing')
  const entities = await fakeHolder('legal-entity@1', { records: [{ name: country === 'PL' ? 'Acme sp. z o.o.' : 'Acme GmbH', country }] })
  const employees = await fakeHolder('employee@1', {
    records: [
      { id: crypto.randomUUID(), firstName: 'Mara', lastName: 'Manager', account: people.manager.id },
      { id: crypto.randomUUID(), firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
      { id: crypto.randomUUID(), firstName: 'Erik', lastName: 'Example', account: people.employee.id },
    ],
    answers: answers as never,
  })
  const [manager, colleague, person] = employees.refs as [string, string, string]
  const records = jobs.map((j) => ({
    id: crypto.randomUUID(),
    employee: person,
    legalEntity: entities.refs[0],
    startDate: '2020-02-01',
    exitDate: j.exit ?? null,
    relationship: j.relationship ?? 'employee',
    manager: j.manager === 'colleague' ? colleague : manager,
    jobTitle: 'Software Engineer',
    jobDescription: j.description ?? 'Building and running the billing service.',
  }))
  const above = line
    ? [
        { id: crypto.randomUUID(), employee: manager, legalEntity: entities.refs[0], startDate: '2015-01-01', exitDate: null, relationship: 'employee', manager: colleague, jobTitle: 'Head of Engineering' },
        { id: crypto.randomUUID(), employee: colleague, legalEntity: entities.refs[0], startDate: '2010-01-01', exitDate: null, relationship: 'employee', manager: null, jobTitle: 'Managing Director' },
      ]
    : []
  const employments = await fakeHolder('employment@1', { records: [...records, ...above] })
  return { employees, employments, refs: employments.refs as string[], records, person, manager, colleague }
}

export type Ref = {
  id: string
  state: string
  kind: string
  manager: string | null
  signer: string | null
  signerTitle: string | null
  assessment: { grades: Record<string, number | null>; notes: Record<string, string> } | null
  draft: string | null
  reviewed: boolean
  finalText: string | null
  issuedOn: string | null
  filed: boolean
  correctionOf: string | null
  suggested: boolean
  pdf: unknown
}
export const get = async (id: string, persona: TestPersona = 'admin') => (await as(persona).action<{ reference: Ref }>('getReference', { id })).reference
