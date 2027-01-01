import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, create, draft, email, people, send, settle, signature, siteSettings, visitor } from './helpers'

type Task = { document: { status: string }; signer: { id: string; status: string; waiting: boolean }; blocked: string | null; fields: Array<{ id: string; type: string; mine: boolean }> }
type Read = { document: { status: string; signedFile: unknown; mine: boolean }; signers: Array<{ id: string; status: string }>; activity: Array<{ kind: string }> }

const colleague = as('colleague')
const member = as('member')
const employee = as('employee')

beforeAll(siteSettings)

describe('members sign in the app', () => {
  it('[S12] someone signs a document themselves: it is completed and signed right away', async () => {
    const id = await create(client, { selfSign: true })
    const { signers } = await client.action<{ signers: Array<{ id: string; person: string | null }> }>('setSigners', { document: id, signers: [{ person: people.admin.id }] })
    await client.action('saveFields', {
      document: id,
      fields: [
        { signer: signers[0]!.id, type: 'signature', page: 1, x: 0.1, y: 0.8, w: 0.3, h: 0.08, required: true },
        { signer: signers[0]!.id, type: 'date', page: 1, x: 0.5, y: 0.8, w: 0.2, h: 0.04 },
        { signer: null, type: 'label', page: 1, x: 0.1, y: 0.1, w: 0.4, h: 0.04, value: 'Contract no. 2026-17' },
      ],
    })
    const sent = await send(id)
    expect(sent.signNow).toBe(signers[0]!.id)
    const task = await client.action<Task>('signingTask', { signer: sent.signNow! })
    expect(task.blocked).toBeNull()
    expect(task.fields.filter((f) => f.mine)).toHaveLength(2)
    await client.action('markViewed', { signer: sent.signNow! })
    const sig = task.fields.find((f) => f.type === 'signature')!.id
    const date = task.fields.find((f) => f.type === 'date')!.id
    await client.action('signAsMember', { signer: sent.signNow!, values: { [sig]: { text: 'Test Admin' }, [date]: { text: '2026-11-12' } } })
    await settle()
    const doc = await client.action<Read>('readDocument', { document: id })
    expect(doc.document.status).toBe('completed')
    expect(doc.document.signedFile).toBeTruthy()
    expect(doc.activity.map((a) => a.kind)).toEqual(expect.arrayContaining(['sent', 'viewed', 'signed', 'completed']))
  })

  it('[S13][S25] a colleague asked to sign sees the document, and its turn comes after the guest before them', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }, { person: people.colleague.id }])
    await send(id)
    const mine = signers[1]!.id
    const list = await colleague.action<{ items: Array<{ id: string; myTurn: string | null }> }>('listDocuments', { view: 'toSign' })
    expect(list.items.some((d) => d.id === id)).toBe(false)
    const task = await colleague.action<Task>('signingTask', { signer: mine })
    expect(task.blocked).toBe('not_your_turn')
    await expect(colleague.action('signAsMember', { signer: mine, values: {} })).rejects.toMatchObject({ status: 409 })
    expect(await colleague.collection('signers').get(mine)).toMatchObject({ id: mine })

    // Someone else neither sees the document nor can act for the colleague.
    await expect(member.action('readDocument', { document: id })).rejects.toMatchObject({ status: 404 })
    await expect(member.action('signingTask', { signer: mine })).rejects.toMatchObject({ status: 404 })
    expect(await member.collection('signers').get(mine).catch(() => null)).toBeNull()
    await expect(visitor.collection('documents').list({})).rejects.toMatchObject({ status: 401 })
  })

  it('[S14] a colleague signs in the app once it is their turn', async () => {
    const { id, signers } = await draft([{ person: people.colleague.id }, { person: people.employee.id }])
    await send(id)
    const [list, task] = await Promise.all([
      colleague.action<{ items: Array<{ id: string; myTurn: string | null }> }>('listDocuments', { view: 'toSign' }),
      colleague.action<Task>('signingTask', { signer: signers[0]!.id }),
    ])
    expect(list.items.find((d) => d.id === id)?.myTurn).toBe(signers[0]!.id)
    await colleague.action('signAsMember', { signer: signers[0]!.id, values: { [task.fields[0]!.id]: signature } })
    await settle()
    const next = await employee.action<Task>('signingTask', { signer: signers[1]!.id })
    expect(next.blocked).toBeNull()
    await employee.action('signAsMember', { signer: signers[1]!.id, values: { [next.fields[0]!.id]: signature } })
    await settle()
    expect((await colleague.action<Read>('readDocument', { document: id })).document.status).toBe('completed')
  })

  it('a colleague asked to sign gets a mail', async () => {
    const { id } = await draft([{ person: people.colleague.id }])
    await send(id)
    const doc = await client.action<{ signers: Array<{ mailState: string | null }> }>('readDocument', { document: id })
    expect(doc.signers.map((s) => s.mailState)).toEqual(['sent'])
  })

  it('[S52] the address of the page in the app mails a colleague who is not signed in their link, once', async () => {
    const { id, signers } = await draft([{ person: people.colleague.id }])
    await send(id)
    const signer = signers[0]!.id
    for (let i = 0; i < 2; i++) expect(await visitor.action('mailLink', { signer })).toEqual({ sent: true })
    await settle()
    const doc = await client.action<Read>('readDocument', { document: id })
    expect(doc.activity.filter((a) => a.kind === 'reminded')).toHaveLength(1)
  })

  it('nobody gets a link for someone outside, or before it is their turn', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }, { person: people.colleague.id }])
    await send(id)
    await expect(visitor.action('mailLink', { signer: signers[0]!.id })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('mailLink', { signer: signers[1]!.id })).rejects.toMatchObject({ status: 409, code: 'not_your_turn' })
  })

  it('[S51] the owner gets no link of a colleague and does not see its key', async () => {
    const { id, signers } = await draft([{ person: people.colleague.id }])
    await send(id)
    const signer = signers[0]!.id
    await expect(client.action('signingLink', { document: id, signer })).rejects.toMatchObject({ status: 422 })
    await expect(client.action('renewLink', { document: id, signer })).rejects.toMatchObject({ status: 422 })
    const seen = await client.collection('signers').get(signer)
    expect(seen?.mailState).toBe('sent')
    expect(seen?.linkKey ?? null).toBeNull()
  })

  it('[S15] a colleague who declines ends the document', async () => {
    const { id, signers } = await draft([{ person: people.colleague.id }])
    await send(id)
    await colleague.action('declineAsMember', { signer: signers[0]!.id, reason: 'Not mine to sign' })
    await settle()
    const doc = await client.action<Read>('readDocument', { document: id })
    expect(doc.document.status).toBe('declined')
    expect(doc.signers[0]!.status).toBe('declined')
    await expect(colleague.action('declineAsMember', { signer: signers[0]!.id })).rejects.toMatchObject({ status: 409 })
  })
})

describe('only the owner and the app move documents', () => {
  it('[S16] the lifecycle refuses steps by anyone it does not name', async () => {
    const { id } = await draft([{ person: people.colleague.id }])
    await expect(colleague.collection('documents').transition(id, 'send')).rejects.toMatchObject({ status: expect.any(Number) })
    await send(id)
    await expect(client.collection('documents').transition(id, 'complete')).rejects.toMatchObject({ status: 403 })
    await expect(client.collection('documents').transition(id, 'decline')).rejects.toMatchObject({ status: 403 })
    await expect(client.collection('documents').transition(id, 'expire')).rejects.toMatchObject({ status: 403 })
    await expect(colleague.collection('documents').transition(id, 'cancel')).rejects.toMatchObject({ status: 403 })
    await expect(colleague.action('cancelDocument', { document: id })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S17] sent documents keep their content, drafts can be changed and deleted', async () => {
    const { id } = await draft([{ name: 'Ada', address: email() }])
    await client.action('updateDocument', { document: id, title: 'Renamed', message: 'Please sign', remindEvery: 0 })
    const other = await draft([{ name: 'Ada', address: email() }])
    await client.action('deleteDocument', { document: other.id })
    await expect(client.action('readDocument', { document: other.id })).rejects.toMatchObject({ status: 404 })
    await send(id)
    await expect(client.action('updateDocument', { document: id, title: 'Changed later' })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('setSigners', { document: id, signers: [] })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('deleteDocument', { document: id })).rejects.toMatchObject({ status: 409 })
    await client.action('updateDocument', { document: id, viewers: [people.manager.id] })
    expect((await as('manager').action<Read>('readDocument', { document: id })).document.mine).toBe(false)
  })

  it('[S24] the audit trail keeps every step and nobody changes it, not even the owner', async () => {
    const { id } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    const trail = await client.collection('activities').list({ where: { document: id } })
    expect(trail.map((a) => a.kind)).toEqual(expect.arrayContaining(['sent', 'invited']))
    const entry = trail[0]
    await expect(client.collection('activities').update(entry!.id, { detail: 'changed' })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(client.collection('activities').delete(entry!.id)).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(client.collection('activities').insert({ document: id, kind: 'completed' })).rejects.toMatchObject({ status: expect.any(Number) })
  })

  it('[S18] each address and each member signs a document once', async () => {
    const address = email()
    const id = await create()
    await expect(client.action('setSigners', { document: id, signers: [{ name: 'Ada', address }, { name: 'Ada again', address: address.toUpperCase() }] })).rejects.toMatchObject({ status: 422 })
    await client.action('setSigners', { document: id, signers: [{ name: 'Ada', address }] })
    await expect(client.collection('signers').insert({ document: id, position: 2, name: 'Ada again', address, status: 'pending' })).rejects.toMatchObject({ status: expect.any(Number) })
    await expect(client.action('sendDocument', { document: id })).rejects.toMatchObject({ status: 422 })
    const sent = await client.action<{ status: string }>('sendDocument', { document: id, addSignatureFields: true })
    expect(sent.status).toBe('sent')
  })
})
