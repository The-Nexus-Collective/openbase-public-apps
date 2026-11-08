import { describe, expect, it } from 'vitest'
import { as, client, newSpreadsheet, texts, type Listed, type Read, type Saved } from './helpers'

const BUDGET = 'Monat,Betrag\nJanuar,1200\nFebruar,800.5\nSumme,=SUM(B2:B3)'

describe('Excel spreadsheets in the drive', () => {
  it('[S1] creates a spreadsheet from CSV rows that lists and reads back calculated', async () => {
    const member = as('member')
    const made = await member.action<Saved & { name: string }>('createSpreadsheet', { title: 'Budget 2027', rows: BUDGET, sheet: 'Plan' })
    expect(made).toMatchObject({ status: 'saved', name: 'Budget 2027.xlsx', version: 1 })

    const listed = await member.action<Listed>('listSpreadsheets', { query: 'budget' })
    expect(listed.spreadsheets.map((s) => s.id)).toContain(made.file)

    const read = await member.action<Read>('readSpreadsheet', { file: made.file, range: 'A1:B4' })
    expect(read).toMatchObject({ name: 'Budget 2027.xlsx', writable: true, sheet: 'Plan', sheets: [{ name: 'Plan' }] })
    expect(texts(read)).toEqual([
      ['Monat', 'Betrag'],
      ['Januar', '1200'],
      ['Februar', '800.5'],
      ['Summe', '2000.5'],
    ])
    expect(read.cells?.[3]?.[1]?.formula).toBe('SUM(B2:B3)')
    const whole = await member.action<Read>('readSpreadsheet', { file: made.file })
    expect(whole.markdown).toContain('| 4 | Summe | 2000.5 |')
  })

  it('[S2] keeps a spreadsheet nobody shared out of sight for a colleague', async () => {
    const sheet = await newSpreadsheet('Gehalt,5000')
    const colleague = as('colleague')
    const listed = await colleague.action<Listed>('listSpreadsheets', {})
    expect(listed.spreadsheets.map((s) => s.id)).not.toContain(sheet.file)
    await expect(colleague.action('readSpreadsheet', { file: sheet.file })).rejects.toMatchObject({ status: 404 })
  })

  it('[S3] refuses every change by a colleague nobody shared the spreadsheet with', async () => {
    const sheet = await newSpreadsheet('Bleibt,1')
    const colleague = as('colleague')
    await expect(colleague.action('setCells', { file: sheet.file, rows: 'Wird,2' })).rejects.toMatchObject({ status: 404 })
    await expect(colleague.action('renameSpreadsheet', { file: sheet.file, name: 'Meins' })).rejects.toMatchObject({ status: 404 })
    const info = await client.action<Read>('readSpreadsheet', { file: sheet.file })
    expect(info.version).toBe(1)
  })

  it('[S4] lets the assistant write a value and recalculates the sum', async () => {
    const sheet = await newSpreadsheet(BUDGET)
    const assistant = as('admin', 'agent')
    const written = await assistant.action<Saved & { range: string; changed: number }>('setCells', { file: sheet.file, at: 'B2', rows: '1500' })
    expect(written).toMatchObject({ status: 'saved', version: 2, range: 'B2:B2', changed: 1 })
    const read = await client.action<Read>('readSpreadsheet', { file: sheet.file, range: 'B4' })
    expect(read.cells?.[0]?.[0]).toEqual({ a1: 'B4', text: '2300.5', formula: 'SUM(B2:B3)' })
  })

  it('[S5] refuses a change based on an older version', async () => {
    const sheet = await newSpreadsheet('Preis,100')
    await client.action('setCells', { file: sheet.file, at: 'B1', rows: '120', version: 1 })
    await expect(client.action('setCells', { file: sheet.file, at: 'B1', rows: '90', version: 1 })).rejects.toMatchObject({ status: 409 })
    const info = await client.action<Read>('readSpreadsheet', { file: sheet.file })
    expect(info.version).toBe(2)
  })

  it('[S6] refuses to write into a sheet the workbook does not have', async () => {
    const sheet = await newSpreadsheet('a,b', client, { sheet: 'Umsatz' })
    await expect(client.action('setCells', { file: sheet.file, sheet: 'Kosten', rows: 'x' })).rejects.toMatchObject({ status: 404, message: expect.stringContaining('Umsatz') })
    const info = await client.action<Read>('readSpreadsheet', { file: sheet.file })
    expect(info.version).toBe(1)
  })

  it('[S7] renames a spreadsheet in the drive', async () => {
    const sheet = await newSpreadsheet('')
    const renamed = await client.action<{ status: string; name: string }>('renameSpreadsheet', { file: sheet.file, name: 'Kalkulation Müller' })
    expect(renamed).toMatchObject({ status: 'saved', name: 'Kalkulation Müller.xlsx' })
    const info = await client.action<Read>('readSpreadsheet', { file: sheet.file })
    expect(info).toMatchObject({ name: 'Kalkulation Müller.xlsx', writable: true })
    const listed = await client.action<Listed>('listSpreadsheets', { query: 'müller' })
    expect(listed.spreadsheets.map((s) => s.name)).toContain('Kalkulation Müller.xlsx')
  })

  it('pastes tab-separated rows and keeps quoted CSV values whole', async () => {
    const sheet = await newSpreadsheet('Name;Notiz\n"Müller; Hans";"sagt ""ja"""', client, { header: false })
    await client.action('setCells', { file: sheet.file, at: 'A3', rows: 'Meier\t42' })
    const read = await client.action<Read>('readSpreadsheet', { file: sheet.file, range: 'A1:B3' })
    expect(texts(read)).toEqual([
      ['Name', 'Notiz'],
      ['Müller; Hans', 'sagt "ja"'],
      ['Meier', '42'],
    ])
  })
})
