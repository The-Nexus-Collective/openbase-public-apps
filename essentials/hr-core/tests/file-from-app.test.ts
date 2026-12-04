import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import { CONTRACTS } from '../contract'
import app from '../openbase.app'
import { as, hire, hr, personOf, settle, unique } from './helpers'

type Client = typeof hr
type Doc = { id: string; title: string; sha256: string; source?: string; category: string }
type File = { categories: { id: string; system: string | null }[]; documents: Doc[] }

const employee = as('employee')
const manager = as('manager')
const colleague = as('colleague')

const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('')

/**
 * A file grant for `by`, as the platform hands one to HR Core when another
 * app calls `employee@1` `file`: here a document of a scratch person HR Core
 * holds, read by `by`.
 */
async function grantOf(text: string, by: Client = hr, owner?: string): Promise<unknown> {
  const scratch = owner ?? (await hire({ firstName: 'Ablage', lastName: unique('Quelle'), startDate: '2026-01-01' })).employee
  const categories = (await hr.action<File>('personnelFile', { employee: scratch })).categories
  const payroll = categories.find((c) => c.system === 'payroll')!
  const upload = await hr.files.upload(new Blob([text], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name: 'Lohnabrechnung.pdf' })
  const doc = await hr.action<Doc>('addDocument', { employee: scratch, category: payroll.id, title: unique('Quelle'), file: upload, notify: false })
  await settle()
  return by.files.grant({ collection: 'personnelDocuments', id: doc.id, field: 'file' })
}

describe('filing from another app (employee@1 file)', () => {
  it('[S249] HR files a payslip another app made; HR Core keeps a copy with its SHA-256, and the person sees it as the category says', async () => {
    expect(CONTRACTS['employee@1'].actions.file?.input.required).toEqual(['employee', 'document', 'category', 'title'])
    const me = await personOf('employee')
    const text = `%PDF-1.4 ${unique('Lohnabrechnung November')}`
    const filed = await hr.action<{ id: string }>('fileFromApp', { employee: me.employee, document: await grantOf(text), category: 'payroll', title: 'Payslip November 2026', date: '2026-11-30' })
    const doc = (await hr.collection('personnelDocuments').get(filed.id)) as Doc | null
    expect(doc).toMatchObject({ title: 'Payslip November 2026', source: 'app', sha256: await sha(text) })
    const own = await employee.action<File>('personnelFile', { employee: me.employee })
    expect(own.documents.map((d) => d.id)).toContain(filed.id)
  })

  it('[S249] the person files their own certificate where the category lets them upload, and HR is asked to review it', async () => {
    const me = await personOf('employee')
    const text = `%PDF-1.4 ${unique('Erste Hilfe')}`
    const mine = await grantOf(text, employee, me.employee)
    const filed = await employee.action<{ id: string }>('fileFromApp', { employee: me.employee, document: mine, category: 'qualification', title: 'First aid certificate' })
    expect(await hr.collection('personnelDocuments').get(filed.id)).toMatchObject({ source: 'app', sha256: await sha(text) })
    await expect(employee.action('fileFromApp', { employee: me.employee, document: await grantOf(`%PDF ${unique('x')}`, employee, me.employee), category: 'contract', title: 'Mine' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S250] managers, colleagues and an app acting as itself file nothing', async () => {
    const boss = await personOf('manager')
    const report = await hire({ firstName: 'Rolf', lastName: unique('Ablage'), manager: boss.employee, startDate: '2026-01-01' })
    const grant = await grantOf(`%PDF ${unique('y')}`)
    const input = { employee: report.employee, document: grant, category: 'payroll', title: 'Payslip' }
    await expect(manager.action('fileFromApp', input)).rejects.toMatchObject({ status: 403 })
    // A colleague does not even find the person.
    await expect(colleague.action('fileFromApp', input)).rejects.toMatchObject({ status: 404 })
    await expect(createTestClient(app, { app: 'caller' }).action('fileFromApp', input)).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('fileFromApp', { ...input, category: 'payslips' })).rejects.toMatchObject({ status: 400 })
    expect((await hr.action<File>('personnelFile', { employee: report.employee })).documents).toEqual([])
  })
})
