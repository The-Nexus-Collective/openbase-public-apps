import { describe, expect, it } from 'vitest'
import { copyRequestNotice } from '../shared/documents'
import { as, day, hire, hr, settle, unique } from './helpers'

type Request = { id: string; receivedOn: string; dueOn: string; requester: string | null; parts: string[]; form: string | null; givenOn: string | null }

describe('copies of a Polish personnel file (OP34)', () => {
  it('[S273] HR records a request for a copy of a Polish file, due 30 days after it came in, is reminded a week before and once late, and marks it given', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kopia Sp. z o.o.'), country: 'PL' })
    const former = await hire({ firstName: 'Anna', lastName: unique('Kopia'), legalEntity: entity.id, startDate: day(-900), exitDate: day(-100) })
    await settle()
    const made = (await hr.action<{ request: Request }>('saveCopyRequest', { employee: former.employee, receivedOn: '2026-11-02', parts: ['c', 'b', 'c'] })).request
    expect(made).toMatchObject({ receivedOn: '2026-11-02', dueOn: '2026-12-02', requester: null, parts: ['b', 'c'], givenOn: null })
    expect(copyRequestNotice(made, '2026-11-24')).toBeNull()
    expect(copyRequestNotice(made, '2026-11-25')).toBe('soon')
    expect(copyRequestNotice(made, '2026-12-02')).toBe('soon')
    expect(copyRequestNotice(made, '2026-12-03')).toBe('late')

    await expect(hr.action('saveCopyRequest', { request: made.id, givenOn: '2026-11-20' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveCopyRequest', { request: made.id, givenOn: '2026-10-01', form: 'electronic' })).rejects.toMatchObject({ status: 400 })
    const given = (await hr.action<{ request: Request }>('saveCopyRequest', { request: made.id, givenOn: '2026-11-20', form: 'electronic' })).request
    expect(given).toMatchObject({ givenOn: '2026-11-20', form: 'electronic', dueOn: '2026-12-02' })
    expect(copyRequestNotice(given, '2026-12-03')).toBeNull()

    const family = (await hr.action<{ request: Request }>('saveCopyRequest', { employee: former.employee, receivedOn: '2026-12-01', requester: 'Jan Kopia (syn)' })).request
    const listed = (await hr.action<{ requests: Request[] }>('copyRequestList', { employee: former.employee })).requests
    expect(listed.map((r) => r.id)).toEqual([family.id, made.id])
    expect(listed[0]).toMatchObject({ requester: 'Jan Kopia (syn)', parts: [], dueOn: '2026-12-31' })

    const gmbh = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Kopie GmbH'), country: 'DE' })
    const german = await hire({ firstName: 'Greta', lastName: unique('Kopie'), legalEntity: gmbh.id, startDate: day(-300) })
    await expect(hr.action('saveCopyRequest', { employee: german.employee })).rejects.toMatchObject({ status: 409 })
  })

  it('[S274] only HR of the person records and reads copy requests', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Wniosek Sp. z o.o.'), country: 'PL' })
    const person = await hire({ firstName: 'Ewa', lastName: unique('Wniosek'), legalEntity: entity.id, startDate: day(-400) })
    await settle()
    await hr.action('saveCopyRequest', { employee: person.employee })
    for (const who of ['member', 'employee', 'colleague'] as const) {
      const listed = await as(who).action('copyRequestList', { employee: person.employee }).then(() => null, (err: { status?: number }) => err.status)
      expect([403, 404]).toContain(listed)
      const saved = await as(who).action('saveCopyRequest', { employee: person.employee }).then(() => null, (err: { status?: number }) => err.status)
      expect([403, 404]).toContain(saved)
    }
    expect(await as('member').collection('copyRequests').list({ limit: 5 })).toEqual([])
  })
})
