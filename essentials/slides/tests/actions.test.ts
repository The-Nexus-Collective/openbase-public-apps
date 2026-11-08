import { describe, expect, it } from 'vitest'
import { as, client, newPresentation, textOf, type Listed, type Read, type Saved } from './helpers'

describe('PowerPoint presentations in the drive', () => {
  it('[S1] creates a presentation from an outline that lists and reads back slide by slide', async () => {
    const member = as('member')
    const made = await member.action<Saved & { name: string; slides: number }>('createPresentation', {
      title: 'Kickoff',
      subtitle: 'Projekt Nord',
      outline: '# Ziele\n- Umsatz steigern\n  - im Norden\n> Kurz halten\n# Zeitplan\nStart im März',
    })
    expect(made).toMatchObject({ status: 'saved', name: 'Kickoff.pptx', version: 1, slides: 3 })

    const listed = await member.action<Listed>('listPresentations', { query: 'kickoff' })
    expect(listed.presentations.map((p) => p.id)).toContain(made.file)

    const read = await member.action<Read>('readPresentation', { file: made.file })
    expect(read).toMatchObject({ name: 'Kickoff.pptx', writable: true, total: 3 })
    expect(textOf(read.slides[0])).toEqual(['Kickoff', 'Projekt Nord'])
    expect(read.slides[1]).toMatchObject({ title: 'Ziele', notes: 'Kurz halten' })
    expect(textOf(read.slides[1])).toEqual(['Ziele', 'Umsatz steigern\nim Norden'])
    expect(read.slides[2]).toMatchObject({ title: 'Zeitplan', notes: '' })
    expect(read.markdown).toContain('Start im März')
  })

  it('[S2] keeps a presentation nobody shared out of sight for a colleague', async () => {
    const deck = await newPresentation('# Geheim')
    const colleague = as('colleague')
    const listed = await colleague.action<Listed>('listPresentations', {})
    expect(listed.presentations.map((p) => p.id)).not.toContain(deck.file)
    await expect(colleague.action('readPresentation', { file: deck.file })).rejects.toMatchObject({ status: 404 })
  })

  it('[S3] refuses every change by a colleague nobody shared the presentation with', async () => {
    const deck = await newPresentation('# Bleibt so')
    const colleague = as('colleague')
    await expect(colleague.action('replaceInPresentation', { file: deck.file, search: 'Bleibt', replace: 'Wird' })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('setSpeakerNotes', { file: deck.file, slide: 1, notes: 'x' })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('renamePresentation', { file: deck.file, name: 'Meins' })).rejects.toMatchObject({ status: 404 })
    const info = await client.action<Read>('readPresentation', { file: deck.file })
    expect(info.version).toBe(1)
  })

  it('[S4] lets the assistant replace text on every slide', async () => {
    const deck = await newPresentation('# Zahlen Q3\n- Umsatz Q3 gestiegen\n# Ausblick')
    const assistant = as('admin', 'agent')
    const changed = await assistant.action<Saved & { replaced: number }>('replaceInPresentation', { file: deck.file, search: 'Q3', replace: 'Q4', all: true })
    expect(changed).toMatchObject({ status: 'saved', replaced: 2, version: 2 })
    const read = await client.action<Read>('readPresentation', { file: deck.file })
    expect(textOf(read.slides[1])).toEqual(['Zahlen Q4', 'Umsatz Q4 gestiegen'])
    expect(textOf(read.slides[2])).toEqual(['Ausblick'])
  })

  it('[S5] sets speaker notes on one slide', async () => {
    const deck = await newPresentation('# Eins\n# Zwei')
    const set = await client.action<Saved & { slide: number }>('setSpeakerNotes', { file: deck.file, slide: 2, notes: 'Hier eine Pause machen' })
    expect(set).toMatchObject({ status: 'saved', slide: 2, version: 2 })
    const read = await client.action<Read>('readPresentation', { file: deck.file })
    expect(read.slides.map((s) => s.notes)).toEqual(['', 'Hier eine Pause machen', ''])
  })

  it('[S6] refuses a change based on an older version', async () => {
    const deck = await newPresentation('# Agenda')
    await client.action('setSpeakerNotes', { file: deck.file, slide: 2, notes: 'eins', version: 1 })
    await expect(client.action('setSpeakerNotes', { file: deck.file, slide: 2, notes: 'zwei', version: 1 })).rejects.toMatchObject({ status: 409 })
    const info = await client.action<Read>('readPresentation', { file: deck.file })
    expect(info.version).toBe(2)
  })

  it('[S7] refuses text that does not occur and slides that do not exist', async () => {
    const deck = await newPresentation('# Agenda')
    await expect(client.action('replaceInPresentation', { file: deck.file, search: 'Budget', replace: 'x' })).rejects.toMatchObject({ status: 400 })
    await expect(client.action('setSpeakerNotes', { file: deck.file, slide: 5, notes: 'x' })).rejects.toMatchObject({ status: 404 })
    const info = await client.action<Read>('readPresentation', { file: deck.file })
    expect(info.version).toBe(1)
  })

  it('[S8] renames a presentation in the drive', async () => {
    const deck = await newPresentation('')
    const renamed = await client.action<{ status: string; name: string }>('renamePresentation', { file: deck.file, name: 'Pitch Müller' })
    expect(renamed).toMatchObject({ status: 'saved', name: 'Pitch Müller.pptx' })
    const info = await client.action<Read>('readPresentation', { file: deck.file })
    expect(info).toMatchObject({ name: 'Pitch Müller.pptx', writable: true })
    const listed = await client.action<Listed>('listPresentations', { query: 'müller' })
    expect(listed.presentations.map((p) => p.name)).toContain('Pitch Müller.pptx')
  })
})
