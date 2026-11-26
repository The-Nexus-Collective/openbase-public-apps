import { describe, expect, it } from 'vitest'
import { TEST_PEOPLE } from '@openbase/app-sdk/testing'
import { as, client, newFile, type Listed } from './helpers'

const names = (l: Listed) => l.files.map((f) => f.name)

describe('Files of OpenDesign', () => {
  it('[S4] lists the files OpenDesign opens, newest first, and not others', async () => {
    const member = as('member')
    const f0 = await newFile("Broschüre.idml", member)
    const f1 = await newFile("Projekt.designcraft", member)
    const text = await newFile('Notizen.txt', member)
    const listed = await member.action<Listed>('listFiles', {})
    const mine = listed.files.filter((f) => [f0.id, f1.id, text.id].includes(f.id))
    expect(mine.map((f) => f.id).sort()).toEqual([f0.id, f1.id].sort())
    const stamps = listed.files.map((f) => f.updatedAt)
    expect(stamps).toEqual([...stamps].sort().reverse())
    expect(mine[0]).toMatchObject({ folder: null, createdBy: TEST_PEOPLE.member.id, version: 1 })
    expect(names(listed)).not.toContain(text.name)
    const found = await member.action<Listed>('listFiles', { query: f0.name.slice(0, f0.name.lastIndexOf('.')) })
    expect(found.files.map((f) => f.id)).toEqual([f0.id])
  })

  it('[S5] renames a file and keeps its type', async () => {
    const file = await newFile("Broschüre.idml")
    expect(await client.action('renameFile', { file: file.id, name: 'Final 2027' })).toMatchObject({ status: 'saved', name: 'Final 2027.idml' })
    expect(names(await client.action<Listed>('listFiles', { query: 'final 2027' }))).toContain('Final 2027.idml')
    expect(await client.action('renameFile', { file: file.id, name: 'Final.txt' })).toMatchObject({ status: 'saved', name: 'Final.txt.idml' })
  })

  it('[S5] refuses an empty name', async () => {
    const file = await newFile("Broschüre.idml")
    await expect(client.action('renameFile', { file: file.id, name: '  ' })).rejects.toMatchObject({ status: 400 })
  })

  it('[S6] keeps a file nobody shared out of sight for a colleague, and leaves other files alone', async () => {
    const file = await newFile("Broschüre.idml")
    const colleague = as('colleague')
    expect(names(await colleague.action<Listed>('listFiles', {}))).not.toContain(file.name)
    await expect(colleague.action('renameFile', { file: file.id, name: 'Meins' })).rejects.toMatchObject({ status: 404 })
    const text = await newFile('Notizen.txt')
    await expect(client.action('renameFile', { file: text.id, name: 'Anders' })).rejects.toMatchObject({ status: 404 })
    expect(names(await client.action<Listed>('listFiles', {}))).toContain(file.name)
  })
})
