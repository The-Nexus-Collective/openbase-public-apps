import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people } from './helpers'

type Entered = { own: string; company: string | null }
type Made = { id: string; slug: string; title: string }
type Listed = { comments: { id: string; author: string | null; text: string; edited: boolean; mine: boolean; removable: boolean }[]; commenting: boolean }
type Read = { markdown: string; parent: string | null }

const employee = as('employee')
const colleague = as('colleague')
const member = as('member')
const manager = as('manager')

const mention = (who: keyof typeof people) => `@[${people[who].name ?? who}](person:${people[who].id})`

let entered: Entered = { own: '', company: null }

beforeAll(async () => {
  entered = await employee.action<Entered>('enter', {})
})

describe('comments', () => {
  async function boothNotes(share: Record<string, string[]> = {}) {
    const shared = await employee.action<Made>('createPage', { parent: entered.own, title: 'Booth Layout Notes' })
    await employee.action('sharePage', { id: shared.id, commenters: [people.colleague.id], ...share })
    return shared
  }

  it('[S81] lets everyone who may comment on a page comment on it', async () => {
    const shared = await boothNotes()
    const theirs = (await colleague.action<{ id: string }>('addComment', { page: shared.id, text: `Can we move the screen left? ${mention('employee')}` })).id
    await employee.action<{ id: string }>('addComment', { page: shared.id, text: 'Yes, by Friday.' })
    const [kept, seen] = await Promise.all([employee.collection('comments').get(theirs), colleague.action<Listed>('comments', { page: shared.id })])
    expect(kept).toMatchObject({ author: people.colleague.id, mentions: [people.employee.id] })
    expect(seen.comments.map((c) => [c.text, c.mine, c.removable])).toEqual([
      [`Can we move the screen left? ${mention('employee')}`, true, true],
      ['Yes, by Friday.', false, false],
    ])
  })

  it('[S81] lets the author of a comment change it', async () => {
    const shared = await boothNotes()
    const theirs = (await colleague.action<{ id: string }>('addComment', { page: shared.id, text: `Can we move the screen left? ${mention('employee')}` })).id
    await colleague.action('editComment', { id: theirs, text: 'Can we move the screen to the left wall?' })
    const [seen] = await Promise.all([
      employee.action<Listed>('comments', { page: shared.id }),
      expect(employee.action('editComment', { id: theirs, text: 'Leave the screen where it is.' })).rejects.toMatchObject({ status: 403 }),
    ])
    expect(seen.comments[0]).toMatchObject({ text: 'Can we move the screen to the left wall?', edited: true, mine: false, removable: true })
  })

  it('[S81] lets someone who may change the page remove any comment', async () => {
    const shared = await boothNotes()
    const [theirs, mine] = await Promise.all([
      colleague.action<{ id: string }>('addComment', { page: shared.id, text: 'Can we move the screen left?' }).then((c) => c.id),
      employee.action<{ id: string }>('addComment', { page: shared.id, text: 'Yes, by Friday.' }).then((c) => c.id),
    ])
    await employee.action('removeComment', { id: theirs })
    expect((await colleague.action<Listed>('comments', { page: shared.id })).comments.map((c) => c.id)).toEqual([mine])
  })

  it('[S81] keeps the mentions of a comment to the people who are there, also after a change', async () => {
    const shared = await boothNotes()
    const gone = '00000000-0000-4000-8000-000000000999'
    const stray = (await colleague.action<{ id: string }>('addComment', { page: shared.id, text: `cc @[Gone](person:${gone}) and ${mention('employee')}` })).id
    expect((await employee.collection('comments').get(stray))?.mentions).toEqual([people.employee.id])
    await colleague.action('editComment', { id: stray, text: `cc @[Gone](person:${gone})` })
    expect((await employee.collection('comments').get(stray))?.mentions ?? []).toEqual([])
    await colleague.action('removeComment', { id: stray })
  })

  it('keeps people the page is shared with to view from commenting, also through the data API', async () => {
    const shared = await boothNotes({ viewers: [people.manager.id] })
    await employee.action('addComment', { page: shared.id, text: 'Yes, by Friday.' })
    const [seen, theirs] = await Promise.all([
      manager.action<Listed>('comments', { page: shared.id }),
      colleague.action<Listed>('comments', { page: shared.id }),
      expect(manager.action('addComment', { page: shared.id, text: 'Can I say something?' })).rejects.toMatchObject({ status: 403 }),
      expect(manager.collection('comments').insert({ page: shared.id, author: people.manager.id, text: 'Sneaking in.' })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    expect([seen.commenting, seen.comments.length]).toEqual([false, 1])
    expect(theirs.commenting).toBe(true)

    await employee.action('sharePage', { id: shared.id, viewers: [], commenters: [people.colleague.id, people.manager.id] })
    const said = (await manager.action<{ id: string }>('addComment', { page: shared.id, text: 'Now I can.' })).id
    await employee.action('sharePage', { id: shared.id, commenters: [people.colleague.id], viewers: [people.manager.id] })
    await expect(manager.action('addComment', { page: shared.id, text: 'And again?' })).rejects.toMatchObject({ status: 403 })
    await employee.action('removeComment', { id: said })
  })

  it('[S82] refuses comments on a page the person may not read or that is deleted, and changes of a comment by anyone but its author', async () => {
    const shared = await boothNotes()
    const mine = (await employee.action<{ id: string }>('addComment', { page: shared.id, text: 'Yes, by Friday.' })).id
    const [hidden] = await Promise.all([
      member.collection('comments').get(mine),
      expect(member.action('addComment', { page: shared.id, text: 'Let me in.' })).rejects.toMatchObject({ status: 404 }),
      expect(member.action('comments', { page: shared.id })).rejects.toMatchObject({ status: 404 }),
      expect(member.collection('comments').insert({ page: shared.id, author: people.member.id, text: 'Sneaking in.' })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.action('editComment', { id: mine, text: 'No, never.' })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.action('removeComment', { id: mine })).rejects.toMatchObject({ status: 403 }),
      expect(colleague.collection('comments').update(mine, { text: 'No, never.' })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.action('addComment', { page: shared.id, text: '   ' })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(hidden).toBeNull()

    await employee.action('archivePage', { id: shared.id })
    const [listed] = await Promise.all([
      employee.action<Listed>('comments', { page: shared.id }),
      expect(colleague.action('addComment', { page: shared.id, text: 'Too late?' })).rejects.toMatchObject({ status: 409 }),
    ])
    expect(listed.comments.map((c) => c.text)).toEqual(['Yes, by Friday.'])
  })
})

type Reacted = { comments: { id: string; reactions: { emoji: string; count: number; mine: boolean; people: string[] }[] }[] }

describe('comments on a property of a row', () => {
  it('starts a thread on the value of a property of a row, which its replies keep, and refuses a property the database does not have', async () => {
    const own = entered.own
    const db = (await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Budget Lines' })).id
    const [amount, row] = await Promise.all([
      employee.action<{ id: string }>('addProperty', { database: db, name: 'Amount', type: 'number' }).then((p) => p.id),
      employee.action<{ id: string }>('addRow', { database: db, title: 'Stage hire' }).then((r) => r.id),
    ])
    const root = (await employee.action<{ id: string }>('addComment', { page: row, text: 'Is this with tax?', property: amount })).id
    await employee.action('addComment', { page: row, text: 'Yes.', thread: root, property: 'ignored' })
    const listed = (await employee.action<{ comments: { text: string; property: string | null }[] }>('comments', { page: row })).comments
    expect(listed.map((c) => [c.text, c.property])).toEqual([
      ['Is this with tax?', amount],
      ['Yes.', amount],
    ])
    await Promise.all([
      expect(employee.action('addComment', { page: row, text: 'Which?', property: 'p404' })).rejects.toMatchObject({ status: 409 }),
      expect(employee.action('addComment', { page: own, text: 'Not a row', property: amount })).rejects.toMatchObject({ status: 409 }),
    ])
  })
})

describe('reactions on comments', () => {
  it('[S160] lets everyone who may comment react with an emoji, counts who reacted, and takes a reaction off when given again', async () => {
    const page = await employee.action<Made>('createPage', { parent: entered.own, title: 'Stand Lighting Notes' })
    await employee.action('sharePage', { id: page.id, commenters: [people.colleague.id], viewers: [people.manager.id] })
    const said = (await employee.action<{ id: string }>('addComment', { page: page.id, text: 'Warm white, not cold.' })).id

    expect(await colleague.action('reactToComment', { id: said, emoji: '👍' })).toMatchObject({ on: true })
    await employee.action('reactToComment', { id: said, emoji: '👍' })
    await employee.action('reactToComment', { id: said, emoji: '🎉' })
    const seen = (await colleague.action<Reacted>('comments', { page: page.id })).comments.find((c) => c.id === said)
    expect(seen?.reactions).toEqual([
      { emoji: '👍', count: 2, mine: true, people: [people.employee.id, people.colleague.id] },
      { emoji: '🎉', count: 1, mine: false, people: [people.employee.id] },
    ])

    expect(await colleague.action('reactToComment', { id: said, emoji: '👍' })).toMatchObject({ on: false })
    const after = (await manager.action<Reacted>('comments', { page: page.id })).comments.find((c) => c.id === said)
    expect(after?.reactions.map((r) => [r.emoji, r.count, r.mine])).toEqual([
      ['👍', 1, false],
      ['🎉', 1, false],
    ])
  })

  async function carpetNotes() {
    const page = await employee.action<Made>('createPage', { parent: entered.own, title: 'Stand Carpet Notes' })
    const [said] = await Promise.all([
      employee.action<{ id: string }>('addComment', { page: page.id, text: 'Blue carpet, please.' }).then((c) => c.id),
      employee.action('sharePage', { id: page.id, commenters: [people.colleague.id], viewers: [people.manager.id] }),
    ])
    return { page, said }
  }

  it('[S161] refuses reactions from people who may only view, words that are no emoji, and reactions written past the actions', async () => {
    const { page, said } = await carpetNotes()
    await Promise.all([
      expect(manager.action('reactToComment', { id: said, emoji: '👍' })).rejects.toMatchObject({ status: 403 }),
      expect(member.action('reactToComment', { id: said, emoji: '👍' })).rejects.toMatchObject({ status: 404 }),
      expect(colleague.action('reactToComment', { id: said, emoji: 'yes' })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.action('reactToComment', { id: said, emoji: '123' })).rejects.toMatchObject({ status: 409 }),
      expect(colleague.collection('reactions').insert({ page: page.id, comment: said, person: people.colleague.id, emoji: '👍' })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
  })

  it('[S161] removing a comment takes its reactions along', async () => {
    const { said } = await carpetNotes()
    await Promise.all([colleague.action('reactToComment', { id: said, emoji: '❤️' }), employee.action('reactToComment', { id: said, emoji: '🇳🇴' })])
    expect(await employee.collection('reactions').list({ where: { comment: said } })).toHaveLength(2)
    await employee.action('removeComment', { id: said })
    expect(await employee.collection('reactions').list({ where: { comment: said } })).toHaveLength(0)
  })

  it('[S161] refuses reactions on an archived page', async () => {
    const { page, said } = await carpetNotes()
    await employee.action('archivePage', { id: page.id })
    await expect(colleague.action('reactToComment', { id: said, emoji: '👍' })).rejects.toMatchObject({ status: 409 })
  })
})

describe('bringing in a file', () => {
  it('[S83] makes a page from a file inside a place the person may change, with the file attached', async () => {
    const saved = await employee.files.save(new Blob(['## Opening\n\nThe roof terrace opens at seven.\n\n- Bring a key card\n']), { folder: null, name: 'Roof Terrace Rules.md' })
    const made = await employee.action<Made>('importPage', { parent: entered.company, file: saved.id })
    expect(made.title).toBe('Roof Terrace Rules')
    const [read, attached] = await Promise.all([colleague.action<Read>('readPage', { page: made.id }), client.collection('attachments').list({ where: { page: made.id } })])
    expect(read.parent).toBe(entered.company)
    expect(read.markdown).toContain('The roof terrace opens at seven.')
    expect(read.markdown).toContain('- Bring a key card')
    expect(attached.map((a) => [a.file, a.name])).toEqual([[saved.id, 'Roof Terrace Rules.md']])
  })

  it('[S84] brings in nothing the person may not read, nor into a place they may not change', async () => {
    const [saved, space, theirs] = await Promise.all([
      employee.files.save(new Blob(['## Plan\n\nThe lift is serviced on Tuesdays.\n']), { folder: null, name: 'Lift Service Plan.md' }),
      client.action<Made>('createSpace', { title: 'Board Minutes Archive', access: 'view' }),
      colleague.files.save(new Blob(['## Plan\n\nThe lift is serviced on Tuesdays.\n']), { folder: null, name: 'Lift Service Copy.md' }),
    ])
    await Promise.all([
      expect(colleague.action('importPage', { parent: entered.company, file: saved.id })).rejects.toMatchObject({ status: expect.any(Number) }),
      expect(colleague.action('importPage', { parent: entered.own, file: saved.id })).rejects.toMatchObject({ status: expect.any(Number) }),
    ])
    await expect(colleague.action('importPage', { parent: space.id, file: theirs.id })).rejects.toMatchObject({ status: 403 })
    const titles = (await client.collection('pages').list({ where: { status: 'active' }, limit: 500 })).map((p) => p.title)
    expect(titles).not.toContain('Lift Service Plan')
    expect(titles).not.toContain('Lift Service Copy')
  })
})
