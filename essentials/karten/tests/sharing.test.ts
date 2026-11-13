import { describe, expect, it } from 'vitest'
import { as, BASE, client, describeCard, illustrated, mailReady, publishCard, settle, TEST_MAILBOX, tokenOf, visitor, type SharedLocked, type SharedOpen } from './helpers'

describe('sharing a card as links', () => {
  it('[S11] lets anyone with a link open the card as published, without signing in and without the address book', async () => {
    const card = await illustrated()
    const person = await client.collection('recipients').insert({ name: 'Mia', address: 'Ringstraße 5, Wien' })
    await client.collection('cards').update(card.id, { recipient: person.id, backEnabled: true, backMessage: 'Alles Liebe zum Geburtstag!', signature: 'Deine Lea', backLayout: 'postcard', senderName: 'Lea', sealColor: '#2f5d50' })
    const published = await publishCard(card.id)
    expect(published.links).toHaveLength(1)
    const token = tokenOf(published.links[0]!.path)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const shared = await visitor.action<SharedOpen>('sharedCard', { token })
    expect(shared).toMatchObject({ locked: false, face: { format: 'a6_portrait', message: 'Alles Liebe zum Geburtstag!', signature: 'Deine Lea', page: { sender: 'Lea', seal: '#2f5d50' } } })
    expect(shared.front).toEqual(expect.any(String))
    expect(shared.front.length).toBeGreaterThan(0)
    expect(JSON.stringify(shared)).not.toContain('Ringstraße')
    expect(JSON.stringify(shared)).not.toContain(person.id)
    expect(await visitor.collection('publications').list().catch(() => [])).toHaveLength(0)
    expect(await visitor.collection('cards').get(card.id).catch(() => null)).toBeNull()

    await client.collection('cards').update(card.id, { backMessage: 'Changed after publishing' })
    expect((await visitor.action<SharedOpen>('sharedCard', { token })).face.message).toBe('Alles Liebe zum Geburtstag!')
    const again = await publishCard(card.id)
    expect(again.links.map((l) => l.path)).toEqual(published.links.map((l) => l.path))
    expect((await visitor.action<SharedOpen>('sharedCard', { token })).face.message).toBe('Changed after publishing')
  })

  it('[S12] guards the links with a password when the sender sets one', async () => {
    const card = await illustrated()
    await expect(publishCard(card.id, { password: 'short' })).rejects.toMatchObject({ status: 422, code: 'weak_password' })
    const published = await publishCard(card.id, { password: 'Sommer im Garten' })
    expect(published.password).toBe(true)
    const token = tokenOf(published.links[0]!.path)
    const locked = await visitor.action<SharedLocked>('sharedCard', { token })
    expect(locked).toMatchObject({ locked: true })
    expect(locked).not.toHaveProperty('front')
    expect(locked).not.toHaveProperty('logo')
    await expect(visitor.action('sharedCard', { token, password: 'Winter' })).rejects.toMatchObject({ status: 403, code: 'wrong_password' })
    expect(await visitor.action<SharedOpen>('sharedCard', { token, password: 'Sommer im Garten' })).toMatchObject({ locked: false })

    await publishCard(card.id, { removePassword: true })
    expect(await visitor.action<SharedOpen>('sharedCard', { token })).toMatchObject({ locked: false })
    expect((await describeCard(card.id)).published).toMatchObject({ password: false })
  })

  it('[S13] closes the links when sharing stops, answers not found for wrong secrets, and lets only the owner publish', async () => {
    const card = await illustrated()
    const token = tokenOf((await publishCard(card.id)).links[0]!.path)
    await expect(visitor.action('sharedCard', { token: `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}` })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('sharedCard', { token: 'short' })).rejects.toMatchObject({ status: 404 })
    const colleague = as('colleague')
    await expect(publishCard(card.id, {}, colleague)).rejects.toBeTruthy()
    await expect(colleague.action('stopSharing', { card: card.id })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('publishCard', { card: card.id })).rejects.toBeTruthy()

    await client.action('stopSharing', { card: card.id })
    await expect(visitor.action('sharedCard', { token })).rejects.toMatchObject({ status: 404 })
    expect((await describeCard(card.id)).published).toBeNull()
  })

  it('[S14] gives every recipient their own link and their own message on the back', async () => {
    const card = await illustrated()
    await client.collection('cards').update(card.id, { backEnabled: true, backMessage: 'Frohe Weihnachten!' })
    const oma = await client.collection('recipients').insert({ name: 'Oma Hilde', emailAddress: 'hilde@example.com', address: 'Dorfstraße 2' })
    const ben = await client.collection('recipients').insert({ name: 'Ben' })
    expect(await client.action<{ added: number }>('addRecipients', { card: card.id, recipients: [oma.id, ben.id, oma.id] })).toEqual({ added: 2 })
    await client.action('addRecipients', { card: card.id, recipients: [], name: 'Nachbarn' })
    const state = await describeCard(card.id)
    expect(state.recipients.map((r) => r.name)).toEqual(['Oma Hilde', 'Ben', 'Nachbarn'])
    expect(new Set(state.recipients.map((r) => r.link)).size).toBe(3)
    await expect(client.action('addRecipients', { card: card.id, recipients: [], name: 'X', emailAddress: 'not-an-address' })).rejects.toMatchObject({ code: 'bad_email' })

    const hilde = state.recipients[0]!
    await client.action('updateRecipient', { send: hilde.id, message: 'Liebe Oma, danke für alles!' })
    await publishCard(card.id)
    expect((await visitor.action<SharedOpen>('sharedCard', { token: tokenOf(hilde.link) })).face.message).toBe('Liebe Oma, danke für alles!')
    expect((await visitor.action<SharedOpen>('sharedCard', { token: tokenOf(state.recipients[1]!.link) })).face.message).toBe('Frohe Weihnachten!')
    expect((await visitor.action<SharedOpen>('sharedCard', { token: tokenOf(hilde.link) })).name).toBe('Oma Hilde')

    await client.action('removeRecipient', { send: state.recipients[2]!.id })
    await expect(visitor.action('sharedCard', { token: tokenOf(state.recipients[2]!.link) })).rejects.toMatchObject({ status: 404 })
    expect((await describeCard(card.id)).recipients).toHaveLength(2)
  })

  it('[S15] mails a published card from a shared mailbox of the app, now or later, and cancels a planned mail', async () => {
    const card = await illustrated()
    const lena = await client.collection('recipients').insert({ name: 'Lena', emailAddress: 'lena@example.com' })
    const tom = await client.collection('recipients').insert({ name: 'Tom', emailAddress: 'tom@example.com' })
    await client.action('addRecipients', { card: card.id, recipients: [lena.id, tom.id] })
    await expect(client.action('mailCard', { card: card.id, base: BASE })).rejects.toMatchObject({ status: 409, code: 'not_published' })
    await mailReady()
    const { accounts } = await client.action<{ accounts: { id: string; addresses: string[] }[] }>('mailSenders', {})
    expect(accounts.flatMap((a) => a.addresses)).toContain(TEST_MAILBOX)

    await publishCard(card.id)
    const [first, second] = (await describeCard(card.id)).recipients
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    expect(await client.action('mailCard', { card: card.id, base: BASE, sends: [second!.id], at: later })).toMatchObject({ scheduled: 1 })
    await client.action('cancelMail', { send: second!.id })
    expect((await describeCard(card.id)).recipients[1]).toMatchObject({ status: 'draft' })
    await expect(client.action('cancelMail', { send: second!.id })).rejects.toMatchObject({ status: 409 })

    await expect(client.action('mailCard', { card: card.id, base: BASE, account: accounts[0]!.id, from: 'someone@else.test' })).rejects.toMatchObject({ code: 'not_from_mailbox' })
    await client.action('mailCard', { card: card.id, base: BASE, sends: [first!.id], subject: 'Für dich', text: 'Schau mal!', account: accounts[0]!.id, from: TEST_MAILBOX })
    await client.triggers.fire('mailOut', `mail:${first!.id}`)
    await settle()
    expect((await describeCard(card.id)).recipients[0]).toMatchObject({ status: 'sent' })
    await expect(client.action('mailCard', { card: card.id, base: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'no_address' })
  })

  it('[S16] copies a card without its recipients and links, and deletes a card with everything it holds', async () => {
    const card = await illustrated()
    await client.collection('elements').insert({ card: card.id, kind: 'text', text: 'Hallo', order: 0 })
    const token = tokenOf((await publishCard(card.id)).links[0]!.path)
    const { card: copyId } = await client.action<{ card: string }>('duplicateCard', { card: card.id })
    const copy = await describeCard(copyId)
    expect(copy).toMatchObject({ artwork: { version: 1, status: 'ready' }, published: null, recipients: [] })
    expect(copy.front).toEqual([{ kind: 'text', text: 'Hallo' }])

    await client.action('deleteCard', { card: card.id })
    expect(await client.collection('cards').get(card.id)).toBeNull()
    expect(await client.collection('artworks').list({ where: { card: card.id } })).toHaveLength(0)
    expect(await client.collection('sends').list({ where: { card: card.id } })).toHaveLength(0)
    await expect(visitor.action('sharedCard', { token })).rejects.toMatchObject({ status: 404 })
    expect(await describeCard(copyId)).toMatchObject({ id: copyId })
  })
})
