import { afterAll, describe, expect, it } from 'vitest'
import { as, client, people, prepared, settle } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string }
type Queried = { database: { writable: boolean; adds: boolean }; rows: { id: string; title: string }[] }
type Link = { id: string; level: string; revokedAt: string | null }

const admin = client
const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')
const member = as('member')

const at = prepared(async () => {
  const mine = await admin.action<Entered>('enter', {})
  const db = await admin.action<Made>('createDatabase', { parent: mine.own, title: 'Expense Claims' })
  await admin.action('sharePage', { id: db.id, adders: [people.employee.id, people.colleague.id], contributors: [people.manager.id], viewers: [people.member.id], ownRows: true })
  const [ana, bo] = await Promise.all([
    employee.action<Made>('addRow', { database: db.id, title: 'Taxi to the fair' }),
    colleague.action<Made>('addRow', { database: db.id, title: 'Hotel in Lyon' }),
  ])
  return { db: db.id, ana: ana.id, bo: bo.id }
})

const titles = (q: Queried) => q.rows.map((r) => r.title).sort()

describe('Can create on a database', () => {
  it('[S908] lets a person who can create add rows and see only the rows they added, and refuses rows from someone who may only view the database, who sees none of them', async () => {
    const [mine, theirs, other, viewed] = await Promise.all([
      employee.action<Queried>('queryView', { database: at.db }),
      colleague.action<Queried>('queryView', { database: at.db }),
      employee.collection('pages').get(at.bo),
      member.action<Queried>('queryView', { database: at.db }),
      expect(member.action('addRow', { database: at.db, title: 'Lunch' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(mine.database).toMatchObject({ writable: false, adds: true })
    expect(titles(mine)).toEqual(['Taxi to the fair'])
    expect(titles(theirs)).toEqual(['Hotel in Lyon'])
    expect(other).toBeNull()
    expect(viewed.rows).toEqual([])
    expect(await employee.action('renamePage', { id: at.ana, title: 'Taxi to the trade fair' })).toMatchObject({ title: 'Taxi to the trade fair' })
  })

  it('[S905] shows the database writers every row', async () => {
    await employee.action('renamePage', { id: at.ana, title: 'Taxi to the trade fair' })
    const [lead, owner] = await Promise.all([manager.action<Queried>('queryView', { database: at.db }), admin.action<Queried>('queryView', { database: at.db })])
    expect(titles(lead)).toEqual(['Hotel in Lyon', 'Taxi to the trade fair'])
    expect(titles(owner)).toEqual(['Hotel in Lyon', 'Taxi to the trade fair'])
  })
})

describe('share link levels', () => {
  const page = prepared(async () => {
    const mine = await admin.action<Entered>('enter', {})
    return admin.action<Made>('createPage', { parent: mine.own, title: 'Stand Layout' })
  })

  it('[S906] makes a comment link and lists it with its level', async () => {
    const made = await admin.action<{ url: string; link: Link }>('createShareLink', { page: page.id, level: 'comment' })
    expect(made.link.level).toBe('comment')
    const { links } = await admin.action<{ links: Link[] }>('shareLinks', { page: page.id })
    expect(links.find((l) => l.id === made.link.id)?.level).toBe('comment')
  })
})

describe('turning member publishing off', () => {
  const held = prepared(async () => {
    const mine = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: mine.own, title: 'My Notes' })
    const made = await employee.action<{ link: Link }>('createShareLink', { page: page.id })
    await admin.action('setPublishSettings', { membersPublish: false })
    await settle()
    return { page: page.id, link: made.link.id }
  })

  afterAll(async () => {
    await admin.action('setPublishSettings', { membersPublish: true })
  })

  it("[S907] ends a member's link on a page the admin may not change", async () => {
    expect(await admin.collection('pages').get(held.page)).toBeNull()
    const { links } = await employee.action<{ links: Link[] }>('shareLinks', { page: held.page })
    expect(links.find((l) => l.id === held.link)?.revokedAt).toEqual(expect.any(String))
  })
})
