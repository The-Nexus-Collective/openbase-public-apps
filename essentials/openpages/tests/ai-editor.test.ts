import { describe, expect, it } from 'vitest'
import { as, newPage } from './helpers'

type Skill = { id: string; name: string; prompt: string }

const manager = as('manager')
const colleague = as('colleague')

describe('more ways to write with AI', () => {
  it('makes a text shorter and changes its tone, and asks for the tone first', async () => {
    const page = await newPage('Launch memo', 'We will launch the new depot on Monday after the last checks.', { by: manager })
    await manager.ai.script([{ match: 'about half as long', text: 'Depot opens Monday.' }, { match: 'Tone: friendly', text: 'Good news: the depot opens Monday!' }], { reset: true })
    expect(await manager.action('writeWithAi', { page: page.id, mode: 'shorter', selection: 'We will launch the new depot on Monday after the last checks.' })).toEqual({ text: 'Depot opens Monday.' })
    await expect(manager.action('writeWithAi', { page: page.id, mode: 'tone', selection: 'Depot opens Monday.' })).rejects.toMatchObject({ status: 422 })
    expect(await manager.action('writeWithAi', { page: page.id, mode: 'tone', tone: 'friendly', selection: 'Depot opens Monday.' })).toEqual({ text: 'Good news: the depot opens Monday!' })
  })
})

describe('saved AI skills', () => {
  it('keeps a person own skills to edit and delete, and nobody else sees them', async () => {
    const made = await colleague.action<Skill>('saveAiSkill', { name: 'Bullet it', prompt: 'Turn the text into three bullets' })
    await colleague.action('saveAiSkill', { id: made.id, name: 'Bullets', prompt: 'Turn the text into bullets' })
    expect((await colleague.action<{ skills: Skill[] }>('aiSkills', {})).skills).toEqual([{ id: made.id, name: 'Bullets', prompt: 'Turn the text into bullets' }])
    expect((await manager.action<{ skills: Skill[] }>('aiSkills', {})).skills.some((s) => s.id === made.id)).toBe(false)
    await expect(manager.action('deleteAiSkill', { id: made.id })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('saveAiSkill', { name: ' ', prompt: 'x' })).rejects.toMatchObject({ status: 422 })
    await colleague.action('deleteAiSkill', { id: made.id })
    expect((await colleague.action<{ skills: Skill[] }>('aiSkills', {})).skills).toEqual([])
  })
})
