import { fakeHolder } from '@openbase/app-sdk/testing'
import { describe, expect, it } from 'vitest'
import { as, eur, hr, hrCore, people } from './helpers'

const monthly = (amount: string) => ({ amount: eur(amount), interval: 'month', paymentsPerYear: 12 })
const full = { weeklyHours: 40, fullTimeHours: 40 }

describe('a person HR Core erases (OPEN-295)', () => {
  it('[S90] their pay information requests, the one through the works council and their statement are gone for good; a colleague’s statement stays', async () => {
    const core = await hrCore(
      [
        { first: 'Erik', last: 'Erased', job: 0, account: people.employee.id, pay: monthly('5000'), hours: full },
        { first: 'Cara', last: 'Stays', job: 0, account: people.colleague.id, pay: monthly('5200'), hours: full },
      ],
      { collectiveBinding: 'bound', worksCouncil: true },
    )
    const [erik, cara] = core.employees as [string, string]
    await fakeHolder('works-council@1', { records: [{ legalEntity: core.entities[0], validFrom: '2024-01-01', validTo: null, members: [people.manager.id] }] })
    await as('employee').action('askPayInfo', { question: 'Wie liege ich?', viaCouncil: true })
    await hr.action('askPayInfo', { employee: erik, channel: 'representative' })
    expect(await hr.action('makeStatements', { legalEntity: core.entities[0], year: 2026 })).toMatchObject({ made: 2 })
    await hr.triggers.settle()

    const held = async (employee: string) => {
      const where = { employee }
      const lists = await Promise.all([
        hr.collection('requests').list({ where, limit: 10 }),
        hr.collection('requests').list({ where, deleted: true, limit: 10 }),
        hr.collection('statements').list({ where, limit: 10 }),
        hr.collection('statements').list({ where, deleted: true, limit: 10 }),
        // HR reads no request through the works council: the person and its members do.
        as('manager').collection('councilRequests').list({ where, limit: 10 }),
        as('manager').collection('councilRequests').list({ where, deleted: true, limit: 10 }),
      ])
      return lists.flat()
    }
    expect(await held(erik)).toHaveLength(3)
    const caras = await held(cara)
    expect(caras).toHaveLength(1)

    await core.raise('erased', erik)
    await hr.triggers.settle()
    expect(await held(erik)).toEqual([])
    expect((await held(cara)).map((r) => r.id).sort()).toEqual(caras.map((r) => r.id).sort())
  })
})
