import { describe, expect, it } from 'vitest'
import { as, client, contribute, fact, ingestAnswer, people, script, settle } from './helpers'

type Jobs = { failed: { id: string }[]; pending: { id: string }[] }

const employee = as('employee')
const colleague = as('colleague')
const manager = as('manager')

describe('shared and private pages', () => {
  const ids = { stipend: '' }

  it('[S56] keeps knowledge handed in as private on a page only its person reads', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Quokka Stipend', sectionHeading: 'Amount', markdown: 'The quokka stipend is 400 a month.' }])])
    const handed = await contribute({ title: 'Quokka stipend', content: fact('The quokka stipend is 400 a month.'), private: true }, employee)
    await settle()

    const [page] = await employee.collection('topics').list({ where: { slug: 'quokka-stipend' }, limit: 1 })
    expect(page).toMatchObject({ shared: false, privateOf: [people.employee.id] })
    expect(page?.body).toContain('400 a month')
    ids.stipend = page!.id
    expect(await employee.collection('contributions').get(handed.id)).toMatchObject({ adminVisible: false })
    expect(await client.collection('topics').get(ids.stipend)).toBeNull()
    expect(await client.collection('contributions').get(handed.id)).toBeNull()
  })

  it('[S46] keeps a private page and its history away from everyone else, admins included', async () => {
    for (const other of [client, colleague]) {
      expect(await other.collection('topics').get(ids.stipend)).toBeNull()
      expect(await other.collection('history').list({ where: { topic: ids.stipend } })).toEqual([])
      expect(await other.collection('topicLinks').list({ where: { topic: ids.stipend } })).toEqual([])
      await expect(other.action('pageView', { id: ids.stipend })).rejects.toMatchObject({ status: 404 })
      await expect(other.action('readPage', { page: ids.stipend })).rejects.toMatchObject({ status: 404 })
    }
  })

  it('[S63] sorts shared knowledge onto shared pages only, also when a private page of the same person has the title', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Quokka Stipend', sectionHeading: 'Policy', markdown: 'The stipend is paid with the March salary.' }])])
    const c = await contribute({ title: 'Quokka stipend', content: fact('The quokka stipend is paid with the March salary.') }, employee)
    await settle()

    expect((await employee.collection('topics').get(ids.stipend))?.body).not.toContain('March salary')
    const shared = await manager.collection('topics').list({ where: { title: 'Quokka Stipend' } })
    expect(shared).toHaveLength(1)
    expect(shared[0]).toMatchObject({ shared: true })
    expect(shared[0]?.body).toContain('March salary')
    expect(shared[0]?.slug).toMatch(/^quokka-stipend-[0-9a-f]{4}$/)
    const kept = await client.collection('contributions').get(c.id)
    expect(kept).toMatchObject({ adminVisible: true, status: 'processed' })
    expect((kept?.audit as { candidateSlugs?: string[] }).candidateSlugs).not.toContain('quokka-stipend')
  })

  it('[S64] keeps a correction to a private page, and what it changes, away from admins', async () => {
    await script([ingestAnswer([{ action: 'rewrite_section', targetPageSlug: 'quokka-stipend', sectionHeading: 'Amount', sectionRewrite: 'The quokka stipend is 450 a month.' }])])
    const c = await employee.action<{ id: string }>('correct', { page: ids.stipend, correction: 'The quokka stipend is 450 a month, not 400.' })
    await settle()

    expect((await employee.collection('topics').get(ids.stipend))?.body).toContain('450 a month')
    expect(await employee.collection('contributions').get(c.id)).toMatchObject({ adminVisible: false, status: 'processed' })
    expect(await client.collection('contributions').get(c.id)).toBeNull()
    expect((await client.collection('contributions').list({ where: { capturedBy: people.employee.id }, limit: 200 })).map((x) => x.id)).not.toContain(c.id)
    const jobs = await client.action<Jobs>('jobs', {})
    expect([...jobs.failed, ...jobs.pending].map((j) => j.id)).not.toContain(c.id)
    await expect(client.action('reprocess', { id: c.id })).rejects.toMatchObject({ status: 404 })
    await expect(client.action('retract', { contribution: c.id })).rejects.toMatchObject({ status: 404 })
    const [open] = await manager.collection('topics').list({ where: { title: 'Quokka Stipend' } })
    expect(open?.body).not.toContain('450 a month')
  })

  it('[S57] gives a shared title whose slug another person holds privately a page of its own, without touching theirs', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Salary Bands', sectionHeading: 'Bands', markdown: 'Band C starts at 61,000.' }])])
    await contribute({ title: 'Salary bands', content: fact('Band C of the salary bands starts at 61,000.'), private: true }, employee)
    await settle()
    const [secret] = await employee.collection('topics').list({ where: { slug: 'salary-bands' }, limit: 1 })
    expect(secret).toMatchObject({ shared: false })

    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Salary Bands', sectionHeading: 'Review', markdown: 'Bands are reviewed each spring.' }])])
    await contribute({ title: 'Salary band review', content: fact('The salary bands are reviewed each spring by the people team.') }, manager)
    await settle()
    const [open] = await manager.collection('topics').list({ where: { title: 'Salary Bands' } })
    expect(open?.slug).toMatch(/^salary-bands-[0-9a-f]{4}$/)
    expect(open?.body).toContain('each spring')
    expect((await employee.collection('topics').get(secret!.id))?.body).not.toContain('each spring')
    expect(await manager.collection('topics').get(secret!.id)).toBeNull()
  })

  it('[S67] leaves tidying, summarising, reverting, deleting and restoring a private page to its person', async () => {
    const before = await employee.collection('topics').get(ids.stipend)
    await expect(colleague.action('consolidatePage', { id: ids.stipend })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('regenerateSummary', { id: ids.stipend })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('revertPage', { page: ids.stipend, number: 0 })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('archivePage', { id: ids.stipend })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('restorePage', { id: ids.stipend })).rejects.toMatchObject({ status: 404 })
    expect(await employee.collection('topics').get(ids.stipend)).toMatchObject({ status: 'active', version: before?.version })
  })
})

describe('the side knowledge goes to', () => {
  it('[S88] keeps a note or contribution handed in as private apart from the same one shared, and tells other apps it is private', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Locker Codes', sectionHeading: 'Codes', markdown: 'My locker is number 41.' }])])
    const note = await employee.action<{ id: string }>('note', { title: 'Locker codes', content: 'My locker is number 41.', private: true })
    await settle()
    const [locker] = await employee.collection('topics').list({ where: { title: 'Locker Codes' }, limit: 1 })
    expect(locker).toMatchObject({ shared: false, visibility: 'private', privateOf: [people.employee.id] })
    expect(await employee.collection('contributions').get(note.id)).toMatchObject({ adminVisible: false })
    expect(await client.collection('topics').get(locker!.id)).toBeNull()

    const text = fact('The bike room is on the ground floor.')
    await script([])
    const shared = await contribute({ kind: 'manual_summary', ref: 'same-source', title: 'Bike room', content: text }, employee)
    const own = await contribute({ kind: 'manual_summary', ref: 'same-source', title: 'Bike room', content: text, private: true }, employee)
    expect(shared.created).toBe(true)
    expect(own).toMatchObject({ created: true })
    expect(own.id).not.toBe(shared.id)
    expect(await contribute({ kind: 'manual_summary', ref: 'same-source', title: 'Bike room', content: text, private: true }, employee)).toEqual({ id: own.id, created: false })
    await settle()
  })

  it('[S89] corrects the person\'s private page before a shared one of the same name, and stays on the side asked for', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Desk Policy', sectionHeading: 'Desks', markdown: 'Desks are shared.' }])])
    await contribute({ title: 'Desk policy', content: fact('Desks in the office are shared.') }, manager)
    await settle()
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Desk Policy', sectionHeading: 'Desks', markdown: 'I sit at desk 12 on Mondays.' }])])
    await contribute({ title: 'Desk policy', content: fact('I sit at desk 12 on Mondays.'), private: true }, employee)
    await settle()
    const [open] = await manager.collection('topics').list({ where: { slug: 'desk-policy' }, limit: 1 })
    const [own] = (await employee.collection('topics').list({ where: { title: 'Desk Policy' } })).filter((p) => !p.shared)
    expect(open?.shared).toBe(true)
    expect(own?.slug).toMatch(/^desk-policy-[0-9a-f]{4}$/)

    await script([ingestAnswer([{ action: 'rewrite_section', targetPageSlug: own!.slug, sectionHeading: 'Desks', sectionRewrite: 'I sit at desk 14 on Mondays.' }])])
    const c = await employee.action<{ id: string }>('correct', { title: 'Desk Policy', correction: 'I sit at desk 14 now, not 12.' })
    await settle()
    expect((await employee.collection('topics').get(own!.id))?.body).toContain('desk 14')
    expect((await manager.collection('topics').get(open!.id))?.body).not.toContain('desk 14')
    expect(await employee.collection('contributions').get(c.id)).toMatchObject({ adminVisible: false })

    await script([ingestAnswer([{ action: 'rewrite_section', targetPageSlug: 'desk-policy', sectionHeading: 'Desks', sectionRewrite: 'Desks are shared and booked a day ahead.' }])])
    await employee.action('correct', { title: 'Desk Policy', private: false, correction: 'Desks are booked a day ahead.' })
    await settle()
    expect((await manager.collection('topics').get(open!.id))?.body).toContain('a day ahead')
    expect((await employee.collection('topics').get(own!.id))?.body).not.toContain('a day ahead')
    await expect(manager.action('correct', { title: 'Desk Policy', private: true, correction: 'Nothing.' })).rejects.toMatchObject({ status: 404 })
  })
})
