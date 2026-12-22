import { describe, expect, it } from 'vitest'
import { as, client, prepared, settle } from './helpers'

type Made = { id: string }
type Run = { trigger: string; status: string; event: { key?: string } }

const employee = as('employee')

async function tree(by: typeof client, parent: string, title: string) {
  const make = async (under: string, name: string) => (await by.action<Made>('createPage', { parent: under, title: name })).id
  const root = await make(parent, title)
  const sides = await Promise.all(['North', 'South'].map((side) => make(root, `${title} ${side}`)))
  const leaves = await Promise.all(sides.flatMap((side, i) => [1, 2, 3].map((n) => make(side, `${title} ${i}.${n}`))))
  return { root, all: [root, ...sides, ...leaves] }
}

const stepsOf = async (root: string) => (await client.triggers.runs({ trigger: 'continueWork', limit: 200 }) as Run[]).filter((r) => r.event.key === `cascade:${root}` && r.status === 'done').length

describe('deleting a tree larger than one step', () => {
  const at = prepared(async () => {
    const { company } = await employee.action<{ company: string }>('enter', {})
    return { company, ...(await tree(employee, company, 'Handbook')) }
  })

  it('moves every page inside to the trash in several steps', async () => {
    await employee.action('archivePage', { id: at.root })
    await settle()
    const pages = await client.collection('pages').list({ where: { trashRoot: at.root }, limit: 50 })
    expect(pages.map((p) => p.id).sort()).toEqual([...at.all].sort())
    expect(pages.every((p) => p.status === 'archived')).toBe(true)
    expect(await stepsOf(at.root)).toBeGreaterThan(1)
  })

  it('brings every page of the deleted tree back', async () => {
    await employee.action('restorePage', { id: at.root })
    await settle()
    const pages = await client.collection('pages').list({ where: { id: { in: at.all } }, limit: 50 })
    expect(pages).toHaveLength(at.all.length)
    expect(pages.every((p) => p.status === 'active' && !p.trashRoot)).toBe(true)
  })

  it('empties the Company space for an admin only, keeping the space', async () => {
    await expect(employee.action('archivePage', { id: at.company, onlyInside: true })).rejects.toMatchObject({ status: 403 })
    await client.action('archivePage', { id: at.company, onlyInside: true })
    await settle()
    const [left, space] = await Promise.all([client.collection('pages').list({ where: { parent: at.company, status: 'active' }, limit: 50 }), client.collection('pages').get(at.company)])
    expect(left).toEqual([])
    expect(space?.status).toBe('active')
  })
})
