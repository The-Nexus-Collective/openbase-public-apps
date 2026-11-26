import { describe, expect, it } from 'vitest'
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

describe('comments', () => {
  async function boothNotes() {
    const entered = await employee.action<Entered>('enter', {})
    const shared = await employee.action<Made>('createPage', { parent: entered.own, title: 'Booth Layout Notes' })
    await employee.action('sharePage', { id: shared.id, commenters: [people.colleague.id] })
    return shared
  }

  it('[S81] lets everyone who may comment on a page comment on it, the author change it, and someone who may change the page remove any', async () => {
    const shared = await boothNotes()
    const theirs = (await colleague.action<{ id: string }>('addComment', { page: shared.id, text: `Can we move the screen left? ${mention('employee')}` })).id
    const mine = (await employee.action<{ id: string }>('addComment', { page: shared.id, text: 'Yes, by Friday.' })).id
    expect(await employee.collection('comments').get(theirs)).toMatchObject({ author: people.colleague.id, mentions: [people.employee.id] })

    const seen = await colleague.action<Listed>('comments', { page: shared.id })
    expect(seen.comments.map((c) => [c.text, c.mine, c.removable])).toEqual([
      [`Can we move the screen left? ${mention('employee')}`, true, true],
      ['Yes, by Friday.', false, false],
    ])
    await colleague.action('editComment', { id: theirs, text: 'Can we move the screen to the left wall?' })
    expect((await employee.action<Listed>('comments', { page: shared.id })).comments[0]).toMatchObject({ text: 'Can we move the screen to the left wall?', edited: true, mine: false, removable: true })

    await expect(employee.action('editComment', { id: theirs, text: 'Leave the screen where it is.' })).rejects.toMatchObject({ status: 403 })
    await employee.action('removeComment', { id: theirs })
    expect((await colleague.action<Listed>('comments', { page: shared.id })).comments.map((c) => c.id)).toEqual([mine])

    const gone = '00000000-0000-4000-8000-000000000999'
    const stray = (await colleague.action<{ id: string }>('addComment', { page: shared.id, text: `cc @[Gone](person:${gone}) and ${mention('employee')}` })).id
    expect((await employee.collection('comments').get(stray))?.mentions).toEqual([people.employee.id])
    await colleague.action('editComment', { id: stray, text: `cc @[Gone](person:${gone})` })
    expect((await employee.collection('comments').get(stray))?.mentions ?? []).toEqual([])
    await colleague.action('removeComment', { id: stray })
  })

  it('keeps people the page is shared with to view from commenting, also through the data API', async () => {
    const shared = await boothNotes()
    await employee.action('addComment', { page: shared.id, text: 'Yes, by Friday.' })
    await employee.action('sharePage', { id: shared.id, viewers: [people.manager.id] })
    const seen = await manager.action<Listed>('comments', { page: shared.id })
    expect([seen.commenting, seen.comments.length]).toEqual([false, 1])
    expect((await colleague.action<Listed>('comments', { page: shared.id })).commenting).toBe(true)
    await expect(manager.action('addComment', { page: shared.id, text: 'Can I say something?' })).rejects.toMatchObject({ status: 403 })
    await expect(manager.collection('comments').insert({ page: shared.id, author: people.manager.id, text: 'Sneaking in.' })).rejects.toMatchObject({ status: expect.any(Number) })

    await employee.action('sharePage', { id: shared.id, viewers: [], commenters: [people.colleague.id, people.manager.id] })
    const said = (await manager.action<{ id: string }>('addComment', { page: shared.id, text: 'Now I can.' })).id
    await employee.action('sharePage', { id: shared.id, commenters: [people.colleague.id], viewers: [people.manager.id] })
    await expect(manager.action('addComment', { page: shared.id, text: 'And again?' })).rejects.toMatchObject({ status: 403 })
    await employee.action('removeComment', { id: said })
  })

  it('[S82] refuses comments on a page the person may not read or that is deleted, and changes of a comment by anyone but its author', async () => {
    const shared = await boothNotes()
    const mine = (await employee.action<{ id: string }>('addComment', { page: shared.id, text: 'Yes, by Friday.' })).id
    await expect(member.action('addComment', { page: shared.id, text: 'Let me in.' })).rejects.toMatchObject({ status: 404 })
    await expect(member.action('comments', { page: shared.id })).rejects.toMatchObject({ status: 404 })
    expect(await member.collection('comments').get(mine)).toBeNull()
    await expect(member.collection('comments').insert({ page: shared.id, author: people.member.id, text: 'Sneaking in.' })).rejects.toMatchObject({ status: expect.any(Number) })

    await expect(colleague.action('editComment', { id: mine, text: 'No, never.' })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('removeComment', { id: mine })).rejects.toMatchObject({ status: 403 })
    await expect(colleague.collection('comments').update(mine, { text: 'No, never.' })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.action('addComment', { page: shared.id, text: '   ' })).rejects.toMatchObject({ status: 409 })

    await employee.action('archivePage', { id: shared.id })
    await expect(colleague.action('addComment', { page: shared.id, text: 'Too late?' })).rejects.toMatchObject({ status: 409 })
    expect((await employee.action<Listed>('comments', { page: shared.id })).comments.map((c) => c.text)).toEqual(['Yes, by Friday.'])
  })
})

type Reacted = { comments: { id: string; reactions: { emoji: string; count: number; mine: boolean; people: string[] }[] }[] }

describe('comments on a property of a row', () => {
  it('starts a thread on the value of a property of a row, which its replies keep, and refuses a property the database does not have', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const db = (await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Budget Lines' })).id
    const amount = (await employee.action<{ id: string }>('addProperty', { database: db, name: 'Amount', type: 'number' })).id
    const row = (await employee.action<{ id: string }>('addRow', { database: db, title: 'Stage hire' })).id
    const root = (await employee.action<{ id: string }>('addComment', { page: row, text: 'Is this with tax?', property: amount })).id
    await employee.action('addComment', { page: row, text: 'Yes.', thread: root, property: 'ignored' })
    const listed = (await employee.action<{ comments: { text: string; property: string | null }[] }>('comments', { page: row })).comments
    expect(listed.map((c) => [c.text, c.property])).toEqual([
      ['Is this with tax?', amount],
      ['Yes.', amount],
    ])
    await expect(employee.action('addComment', { page: row, text: 'Which?', property: 'p404' })).rejects.toMatchObject({ status: 409 })
    await expect(employee.action('addComment', { page: own, text: 'Not a row', property: amount })).rejects.toMatchObject({ status: 409 })
  })
})

describe('reactions on comments', () => {
  it('[S160] lets everyone who may comment react with an emoji, counts who reacted, and takes a reaction off when given again', async () => {
    const entered = await employee.action<Entered>('enter', {})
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

  it('[S161] refuses reactions from people who may only view, words that are no emoji, and reactions written past the actions; removing the comment takes its reactions along', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const page = await employee.action<Made>('createPage', { parent: entered.own, title: 'Stand Carpet Notes' })
    await employee.action('sharePage', { id: page.id, commenters: [people.colleague.id], viewers: [people.manager.id] })
    const said = (await colleague.action<{ id: string }>('addComment', { page: page.id, text: 'Grey carpet, please.' })).id

    await expect(manager.action('reactToComment', { id: said, emoji: '👍' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('reactToComment', { id: said, emoji: '👍' })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('reactToComment', { id: said, emoji: 'yes' })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.action('reactToComment', { id: said, emoji: '123' })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.collection('reactions').insert({ page: page.id, comment: said, person: people.colleague.id, emoji: '👍' })).rejects.toMatchObject({ status: expect.any(Number) })

    await colleague.action('reactToComment', { id: said, emoji: '❤️' })
    await employee.action('reactToComment', { id: said, emoji: '🇳🇴' })
    expect(await employee.collection('reactions').list({ where: { comment: said } })).toHaveLength(2)
    await colleague.action('removeComment', { id: said })
    expect(await employee.collection('reactions').list({ where: { comment: said } })).toHaveLength(0)

    const kept = (await employee.action<{ id: string }>('addComment', { page: page.id, text: 'Blue then.' })).id
    await employee.action('archivePage', { id: page.id })
    await expect(colleague.action('reactToComment', { id: kept, emoji: '👍' })).rejects.toMatchObject({ status: 409 })
  })
})

describe('bringing in a file', () => {
  it('[S83] makes a page from a file inside a place the person may change, with the file attached', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const saved = await employee.files.save(new Blob(['## Opening\n\nThe roof terrace opens at seven.\n\n- Bring a key card\n']), { folder: null, name: 'Roof Terrace Rules.md' })
    const made = await employee.action<Made>('importPage', { parent: entered.company, file: saved.id })
    expect(made.title).toBe('Roof Terrace Rules')
    const read = await colleague.action<Read>('readPage', { page: made.id })
    expect(read.parent).toBe(entered.company)
    expect(read.markdown).toContain('The roof terrace opens at seven.')
    expect(read.markdown).toContain('- Bring a key card')
    expect((await client.collection('attachments').list({ where: { page: made.id } })).map((a) => [a.file, a.name])).toEqual([[saved.id, 'Roof Terrace Rules.md']])
  })

  it('[S84] brings in nothing the person may not read, nor into a place they may not change', async () => {
    const entered = await employee.action<Entered>('enter', {})
    const saved = await employee.files.save(new Blob(['## Plan\n\nThe lift is serviced on Tuesdays.\n']), { folder: null, name: 'Lift Service Plan.md' })
    await expect(colleague.action('importPage', { parent: entered.company, file: saved.id })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(colleague.action('importPage', { parent: entered.own, file: saved.id })).rejects.toMatchObject({ status: expect.any(Number) })
    const space = await client.action<Made>('createSpace', { title: 'Board Minutes Archive', access: 'view' })
    const theirs = await colleague.files.save(new Blob(['## Plan\n\nThe lift is serviced on Tuesdays.\n']), { folder: null, name: 'Lift Service Copy.md' })
    await expect(colleague.action('importPage', { parent: space.id, file: theirs.id })).rejects.toMatchObject({ status: 403 })
    const titles = (await client.collection('pages').list({ where: { status: 'active' }, limit: 500 })).map((p) => p.title)
    expect(titles).not.toContain('Lift Service Plan')
    expect(titles).not.toContain('Lift Service Copy')
  })
})
