import { describe, expect, it } from 'vitest'
import { as, client, createCard, describeCard, illustrated, messageAnswer, people, script, settle, upload } from './helpers'

const AREA = { left: 0.2, top: 0.3, right: 0.5, bottom: 0.6 }

describe('making a card', () => {
  it('[S1] starts a card for a person of the address book with defaults in their language', async () => {
    const anna = await client.collection('recipients').insert({ name: 'Anna', language: 'de', interests: 'Gärtnern, Jazz', emailAddress: 'Anna@Example.com' })
    const card = await createCard({ recipient: anna.id, edges: 'lg' })
    expect(card).toMatchObject({ title: 'Karte für Anna', kind: 'illustration', style: 'playful_illustration', tone: 'warm', language: 'de', recipient: anna.id, artwork: null })
    expect(card.next.join(' ')).toContain('cards.description')
    expect(card.recipients).toEqual([expect.objectContaining({ name: 'Anna', email: 'anna@example.com', status: 'draft' })])
    const stored = await client.collection('cards').get(card.id)
    expect(stored).toMatchObject({ useInterests: true, owner: people.admin.id, edges: 'lg', backEnabled: false })
  })

  it('[S2] paints the artwork from the idea: planned by the text model, drawn by the image model, then shown on the card', async () => {
    const empty = await createCard()
    await expect(client.action('generateArtwork', { card: empty.id })).rejects.toMatchObject({ status: 422, code: 'no_idea' })

    const card = await illustrated()
    expect(card.artwork).toMatchObject({ version: 1, status: 'ready' })
    expect(card.versions).toEqual([expect.objectContaining({ version: 1, source: 'generated', status: 'ready' })])
    const [version] = await client.collection('artworks').list({ where: { card: card.id } })
    expect(version!.image?.contentType).toMatch(/^image\//)
    expect(version!.concept).toBe('A fox reading under a lamp')
    expect(version!.model).toBe('openai/gpt-image-2.6-sunburst')
  })

  it('[S3] changes the whole picture in a new version and can go back to an earlier one', async () => {
    const card = await illustrated()
    await client.action('reviseArtwork', { card: card.id, instruction: 'make the lamp light warmer' })
    await settle()
    const revised = await describeCard(card.id)
    expect(revised.artwork).toMatchObject({ version: 2, status: 'ready' })
    expect(revised.versions[1]).toMatchObject({ source: 'revised', instruction: 'make the lamp light warmer' })
    const [v2] = await client.collection('artworks').list({ where: { card: card.id, number: 2 } })
    expect(v2!.basedOn).toBe(card.artwork!.id)

    await client.action('chooseArtwork', { card: card.id, version: 1 })
    expect((await describeCard(card.id)).artwork).toMatchObject({ version: 1 })
    await expect(client.action('chooseArtwork', { card: card.id, version: 9 })).rejects.toMatchObject({ status: 404 })
  })

  it('[S4] refuses a change while the card has no finished artwork', async () => {
    const card = await createCard({ description: 'Two cats on a roof' })
    await expect(client.action('reviseArtwork', { card: card.id, instruction: 'add the moon' })).rejects.toMatchObject({ status: 409, code: 'no_artwork' })
  })

  it('[S5] repaints only a painted area: the new picture waits until the editor sets the area into the version it changes', async () => {
    const card = await illustrated()
    const mask = await upload('artworks', 'mask')
    const guide = await upload('artworks', 'guide')
    await client.action('repaintArea', { card: card.id, instruction: 'a red balloon in the sky', mask, guide, ...AREA })
    await settle()
    const [area] = await client.collection('artworks').list({ where: { card: card.id, number: 2 } })
    expect(area).toMatchObject({ source: 'area', status: 'compose', basedOn: card.artwork!.id, area: AREA, instruction: 'a red balloon in the sky' })
    expect(area!.raw?.contentType).toMatch(/^image\//)
    expect((await describeCard(card.id)).artwork).toMatchObject({ version: 1 })

    await client.action('finishArea', { artwork: area!.id, image: await upload('artworks', 'image') })
    const done = await describeCard(card.id)
    expect(done.artwork).toMatchObject({ version: 2, status: 'ready' })
    expect(done.versions.map((v) => v.source)).toEqual(['generated', 'area'])
  })

  it('[S6] refuses an area change without a finished version, without an area, and a second finish', async () => {
    const draft = await createCard({ description: 'A quiet harbour' })
    const mask = await upload('artworks', 'mask')
    const guide = await upload('artworks', 'guide')
    await expect(client.action('repaintArea', { card: draft.id, instruction: 'a lighthouse', mask, guide, ...AREA })).rejects.toMatchObject({ status: 409, code: 'no_artwork' })

    const card = await illustrated()
    await expect(client.action('repaintArea', { card: card.id, instruction: 'a lighthouse', mask, guide, left: 0.5, top: 0.5, right: 0.5, bottom: 0.7 })).rejects.toMatchObject({ status: 422, code: 'no_area' })
    await expect(client.action('finishArea', { artwork: card.artwork!.id, image: await upload('artworks', 'image') })).rejects.toMatchObject({ status: 409, code: 'not_compose' })
  })

  it('[S7] paints surroundings around the frames of a photo card and keeps the photos out of it', async () => {
    const card = await createCard({ kind: 'photo', format: 'square' })
    expect(card).toMatchObject({ kind: 'photo', style: 'watercolor' })
    await client.collection('cards').update(card.id, { photoLayout: 'pair' })
    await client.collection('photos').insert({ card: card.id, slot: 0, image: await upload('photos', 'image'), zoom: 1.4 })
    await client.collection('photos').insert({ card: card.id, slot: 1, image: await upload('photos', 'image') })
    expect((await describeCard(card.id)).photos).toBe(2)

    await client.action('paintSurroundings', { card: card.id, guide: await upload('artworks', 'guide') })
    await settle()
    const painted = await describeCard(card.id)
    expect(painted.artwork).toMatchObject({ version: 1, status: 'ready' })
    expect(painted.versions[0]).toMatchObject({ source: 'surroundings' })
    expect((await client.collection('cards').get(card.id))!.photoBackground).toBe('illustrated')

    const illustration = await createCard({ description: 'A meadow' })
    await expect(client.action('paintSurroundings', { card: illustration.id, guide: await upload('artworks', 'guide') })).rejects.toMatchObject({ status: 422, code: 'not_photo_card' })
    await expect(client.action('generateArtwork', { card: card.id })).rejects.toMatchObject({ status: 422, code: 'photo_card' })
  })

  it('[S8] refuses a second photo in the same frame', async () => {
    const card = await createCard({ kind: 'photo' })
    await client.collection('photos').insert({ card: card.id, slot: 0, image: await upload('photos', 'image') })
    await expect(client.collection('photos').insert({ card: card.id, slot: 0, image: await upload('photos', 'image') })).rejects.toBeTruthy()
    expect(await client.collection('photos').list({ where: { card: card.id } })).toHaveLength(1)
  })

  it('[S9] drafts the message for the back without saving it', async () => {
    const description = `A sailing boat at sunset, ${crypto.randomUUID()}`
    const card = await createCard({ description, language: 'en' })
    await script([messageAnswer('  Dear Tom, fair winds for your new year!  ', description)])
    const { message } = await client.action<{ message: string }>('suggestMessage', { card: card.id, wish: 'short and cheerful' })
    expect(message).toBe('Dear Tom, fair winds for your new year!')
    expect((await client.collection('cards').get(card.id))!.backMessage ?? null).toBeNull()
  })

  it('[S10] layers text and emoji on the front and moves a layer forward and to the back', async () => {
    const card = await createCard()
    const text = await client.collection('elements').insert({ card: card.id, kind: 'text', text: 'Alles Gute!', font: 'serif', order: 0, x: 0.5, y: 0.2 })
    const emoji = await client.collection('elements').insert({ card: card.id, kind: 'emoji', text: '🎉', order: 1, x: 0.8, y: 0.8 })
    const heart = await client.collection('elements').insert({ card: card.id, kind: 'emoji', text: '❤️', order: 2 })
    expect((await describeCard(card.id)).front).toHaveLength(3)

    await client.action('arrangeElement', { element: text.id, move: 'forward' })
    const order = async () => (await client.collection('elements').list({ where: { card: card.id }, orderBy: { field: 'order', direction: 'asc' } })).map((e) => e.id)
    expect(await order()).toEqual([emoji.id, text.id, heart.id])
    await client.action('arrangeElement', { element: heart.id, move: 'back' })
    expect(await order()).toEqual([heart.id, emoji.id, text.id])
    await expect(as('colleague').action('arrangeElement', { element: heart.id, move: 'front' })).rejects.toMatchObject({ status: 404 })
  })

  it('[S17][S30] keeps cards, versions and the address book private to the person who made them', async () => {
    const card = await illustrated()
    const person = await client.collection('recipients').insert({ name: 'Grandpa Joe', address: 'Hauptstraße 1, Berlin' })
    expect(await client.collection('cards').get(card.id)).toMatchObject({ id: card.id })
    expect(await client.collection('recipients').get(person.id)).toMatchObject({ name: 'Grandpa Joe' })
    const colleague = as('colleague')
    expect(await colleague.collection('cards').get(card.id).catch(() => null)).toBeNull()
    expect(await colleague.collection('cards').list()).toHaveLength(0)
    expect(await colleague.collection('artworks').list()).toHaveLength(0)
    expect(await colleague.collection('sends').list()).toHaveLength(0)
    expect(await colleague.collection('recipients').get(person.id).catch(() => null)).toBeNull()
    await expect(colleague.action('describeCard', { card: card.id })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('generateArtwork', { card: card.id })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.collection('cards').update(card.id, { title: 'mine' })).rejects.toBeTruthy()
    await expect(colleague.action('createCard', { kind: 'illustration', format: 'square', recipient: person.id })).rejects.toMatchObject({ status: 404 })
  })
})
