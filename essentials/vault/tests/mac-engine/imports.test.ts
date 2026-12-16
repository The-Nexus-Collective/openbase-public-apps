import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { describeEngine, macEngine } from './engine'

type Vectors = { cases: Array<{ includeArchived: boolean; vaults: Array<{ name: string; items: Array<{ content: { title: string } }> }> }> }

describeEngine('Vault for Mac engine against the Vault actions', () => {
  const mac = macEngine()
  it('imports a 1Password export the web reads', async () => {
    const vectors = JSON.parse(readFileSync(new URL('../../desktop/vectors/onepux.json', import.meta.url), 'utf8')) as Vectors
    const expected = vectors.cases.find((c) => !c.includeArchived)!.vaults[0]!
    const imported = await mac.run<{ id: string; name: string }>('the_mac_imports_a_1password_export_the_web_reads')
    const { contents, label } = await mac.read(mac.people.me, imported.id)
    const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title)
    expect(label?.name).toBe(expected.name)
    expect(contents.sort(byTitle)).toEqual(expected.items.map((i) => i.content).sort(byTitle))
  })
})
