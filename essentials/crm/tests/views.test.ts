import { describe, expect, it } from 'vitest'
import { admin, domainOf, emailOf, member, unique } from './helpers'

type Page<R> = { rows: R[]; total: number }
type Sum = { currency: string; amount: number }

describe('read models of the OpenCRM pages', () => {
  it('lists organizations and people by search and state with totals, people with their organization and job title', async () => {
    const tag = unique('Viewco')
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: `${tag} GmbH`, domain: domainOf('viewco'), country: 'DE', phone: '+49 30 987654' })
    const sub = await admin.action<{ id: string }>('upsertOrganization', { name: `${tag} AS`, domain: domainOf('viewco'), country: 'NO', parent: org.id })
    const ada = await admin.action<{ id: string }>('upsertPerson', {
      name: `${tag} Ada`,
      givenName: 'Ada',
      familyName: 'Lovelace',
      language: 'de-de',
      formOfAddress: 'formal',
      email: emailOf('ada'),
    })
    await admin.action('linkAffiliation', { person: ada.id, organization: org.id, title: 'Buyer', primary: true })

    const orgs = await member.action<Page<{ id: string; name: string; parentName: string | null }>>('listOrganizationsView', { query: tag, limit: 1 })
    expect(orgs.total).toBe(2)
    expect(orgs.rows).toHaveLength(1)
    const german = await member.action<Page<{ id: string; parentName: string | null }>>('listOrganizationsView', { query: tag, country: 'DE' })
    expect(german.rows.map((r) => r.id)).toEqual([org.id])
    const children = await member.action<Page<{ id: string; parentName: string | null }>>('listOrganizationsView', { parent: org.id })
    expect(children.rows).toEqual([expect.objectContaining({ id: sub.id, parentName: `${tag} GmbH` })])
    const former = await member.action<Page<{ id: string }>>('listOrganizationsView', { query: tag, state: 'former' })
    expect(former.total).toBe(0)

    const people = await member.action<Page<{ id: string; organizationName: string | null; jobTitle: string | null; language: string | null }>>('listPeopleView', {
      query: tag,
      language: 'DE-de',
      formOfAddress: 'formal',
    })
    expect(people.rows).toEqual([
      expect.objectContaining({ id: ada.id, organizationName: `${tag} GmbH`, jobTitle: 'Buyer', language: 'de-DE' }),
    ])
  })

  it('sums deal amounts per currency without converting, on the list and per stage on the board', async () => {
    const tag = unique('Boardco')
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: tag, domain: domainOf('boardco') })
    await admin.action('openDeal', { title: `${tag} A`, organization: org.id, stage: 'new', amount: 100_00, currency: 'EUR' })
    await admin.action('openDeal', { title: `${tag} B`, organization: org.id, stage: 'new', amount: 50_00, currency: 'EUR' })
    await admin.action('openDeal', { title: `${tag} C`, organization: org.id, stage: 'quoted', amount: 70_00, currency: 'USD' })

    const list = await member.action<Page<{ organizationName: string | null }> & { sums: Sum[] }>('listDealsView', { query: tag })
    expect(list.total).toBe(3)
    expect(list.rows.every((r) => r.organizationName === tag)).toBe(true)
    expect(list.sums).toEqual([
      { currency: 'EUR', amount: 150_00 },
      { currency: 'USD', amount: 70_00 },
    ])

    const board = await member.action<{ pipeline: string; columns: Array<{ stage: string; count: number; sums: Sum[]; deals: Array<{ title: string }> }> }>('dealBoard', { query: tag })
    expect(board.pipeline).toBe('sales')
    const newCol = board.columns.find((c) => c.stage === 'new')
    expect(newCol).toMatchObject({ count: 2, sums: [{ currency: 'EUR', amount: 150_00 }] })
    expect(board.columns.find((c) => c.stage === 'quoted')?.sums).toEqual([{ currency: 'USD', amount: 70_00 }])
    expect(board.columns.map((c) => c.stage)).toEqual(['new', 'quoted', 'won', 'lost'])
  })

  it('renames a deal for editors only', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: unique('Renameco'), domain: domainOf('renameco') })
    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Old title', organization: org.id })
    const renamed = await admin.action<{ title: string }>('updateDeal', { deal: deal.id, title: '  New title ' })
    expect(renamed.title).toBe('New title')
    await expect(member.action('updateDeal', { deal: deal.id, title: 'Nope' })).rejects.toMatchObject({ status: 403 })
  })
})
