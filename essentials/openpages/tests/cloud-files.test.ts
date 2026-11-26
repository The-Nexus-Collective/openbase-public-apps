import { describe, expect, it } from 'vitest'
import { fromMarkdown, toMarkdown } from '../shared/blocks/markdown'
import { cloudConnectorOf, cloudIcon, cloudName } from '../shared/cloud-files'
import { as } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string }
type Cloud = { state: string; connector: string | null; url: string; name: string; kind: string; owner: string | null; modifiedAt: string | null }
type CellFile = { id: string; file: unknown; link: { url: string; connector: string | null; name: string; kind: string } | null }

const employee = as('employee')
const DOC = 'https://docs.google.com/document/d/1PlanAbCdEf/edit'

async function database(title: string): Promise<string> {
  const { own } = await employee.action<{ own: string }>('enter', {})
  return (await employee.action<Made>('createDatabase', { parent: own, title })).id
}

async function filesAndRow(title: string): Promise<{ files: Property; row: string }> {
  const db = await database(title)
  const [files, row] = await Promise.all([
    employee.action<Property>('addProperty', { database: db, name: 'Files', type: 'files' }),
    employee.action<Made>('addRow', { database: db, title: 'Acme' }),
  ])
  return { files, row: row.id }
}

describe('files in cloud storage', () => {
  it('[S243] reads a cloud file through the person\'s account and says when it cannot', async () => {
    const [found, noAccess, notConnected, unsupported] = await Promise.all([
      employee.action<Cloud>('remoteFile', { url: `${DOC}#heading` }),
      employee.action<Cloud>('remoteFile', { url: 'https://contoso.sharepoint.com/sites/team/missing42-Plan.pdf' }),
      employee.action<Cloud>('remoteFile', { url: 'https://1drv.ms/w/unconnected7' }),
      employee.action<Cloud>('remoteFile', { url: 'https://example.com/report.pdf' }),
      expect(employee.action('remoteFile', { url: 'http://docs.google.com/document/d/1PlanAbCdEf' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(found).toMatchObject({ state: 'found', connector: 'google_workspace', url: DOC, name: 'Test file 1PlanAbCdEf', kind: 'file', owner: 'Test owner', modifiedAt: '2026-01-02T03:04:05.000Z' })
    expect(noAccess).toMatchObject({ state: 'no_access', connector: 'microsoft_365', name: 'missing42-Plan.pdf' })
    expect(notConnected).toMatchObject({ state: 'not_connected', connector: 'microsoft_365' })
    expect(unsupported).toMatchObject({ state: 'unsupported', connector: null, name: 'report.pdf' })
  })

  it('[S244] keeps cloud files in a Files & media property next to uploads and takes them off', async () => {
    const { files, row } = await filesAndRow('Contracts')
    const values = await employee.action<Record<string, CellFile[]>>('attachCellLink', { row, property: files.id, url: DOC })
    expect(values[files.id]).toEqual([{ id: expect.any(String), file: null, link: { url: DOC, connector: 'google_workspace', name: 'Test file 1PlanAbCdEf', kind: 'file', mediaType: 'application/pdf' } }])
    const [more] = await Promise.all([
      employee.action<Record<string, CellFile[]>>('attachCellLink', { row, property: files.id, url: 'https://contoso.sharepoint.com/sites/team/missing42-Old.pdf' }),
      expect(employee.action('attachCellLink', { row, property: files.id, url: 'ftp://example.com/x' })).rejects.toMatchObject({ status: 422 }),
    ])
    expect(more[files.id]!.map((f) => f.link?.name)).toEqual(['Test file 1PlanAbCdEf', 'missing42-Old.pdf'])
    const after = await employee.action<Record<string, CellFile[]>>('removeCellFile', { id: more[files.id]![0]!.id })
    expect(after[files.id]!.map((f) => f.link?.name)).toEqual(['missing42-Old.pdf'])
  })

  it('[S246] copies cloud files with a duplicated row', async () => {
    const { files, row } = await filesAndRow('Deals')
    await employee.action('attachCellLink', { row, property: files.id, url: DOC })
    const { ids: [copy] } = await employee.action<{ ids: string[] }>('duplicateRows', { rows: [row] })
    const copied = await employee.action<{ row: { values: Record<string, CellFile[]> } }>('row', { page: copy! })
    expect(copied.row.values[files.id]!.map((f) => f.link?.url)).toEqual([DOC])
  })

  it('[S245] knows cloud links on the page and keeps a cloud-file block in Markdown', () => {
    expect(cloudConnectorOf(DOC)).toBe('google_workspace')
    expect(cloudConnectorOf('https://contoso.sharepoint.com/:x:/s/team/EabcDEF')).toBe('microsoft_365')
    expect(cloudConnectorOf('https://example.com/file/d/123456')).toBeNull()
    expect(cloudName('https://contoso.sharepoint.com/sites/team/Q3%20Plan.pdf')).toBe('Q3 Plan.pdf')
    expect(cloudIcon({ mediaType: 'application/vnd.google-apps.spreadsheet' })).toBe('📊')
    expect(cloudIcon({ kind: 'folder' })).toBe('📁')
    const markdown = `[Plan](${DOC} "cloud")`
    const { blocks } = fromMarkdown(markdown)
    expect(blocks[0]).toMatchObject({ type: 'cloudFile', props: { url: DOC, connector: 'google_workspace', name: 'Plan' } })
    expect(toMarkdown(blocks).trim()).toBe(markdown)
  })
})
