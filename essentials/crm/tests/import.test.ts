import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { admin, domainOf, emailOf, member, settle, unique } from './helpers'

type ImportRunView = {
  id: string
  state: string
  counts: Record<string, number>
  missing: Array<{ lookup: string; field: string; value: string; rows: number }>
  rows: Array<{ line: number; status: string; reason: string | null }>
  canUndo: boolean
}

const csv = (rows: string[][]) => rows.map((r) => r.join(';')).join('\n')

async function uploadCsv(client: typeof admin, name: string, body: string): Promise<FileRef> {
  return client.files.upload(new Blob([body], { type: 'text/csv' }), {
    collection: 'importRuns',
    field: 'source',
    name,
  })
}

describe('CSV/Excel import with dry run and undo', () => {
  it('[S27] imports organizations with dry run, customerNumber, stop and continue', async () => {
    const described = await admin.action<{ target: string; fields: unknown[] }>('importDescribe', { target: 'organizations' })
    expect(described.target).toBe('organizations')
    expect(described.fields.length).toBeGreaterThan(0)

    const d1 = domainOf('imp-org1')
    const cn1 = `880${Math.floor(10000 + Math.random() * 80000)}`
    const orgFile = await uploadCsv(
      admin,
      'orgs.csv',
      csv([
        ['Name', 'Domain', 'Industry', 'Country', 'Customer Number'],
        ['Import One GmbH', d1, 'Tech', 'DE', cn1],
      ]),
    )
    const orgStart = await admin.action<{ id: string }>('importStart', { target: 'organizations', file: orgFile })
    await admin.action('importCheck', { run: orgStart.id })
    await settle()
    const orgChecked = await admin.action<ImportRunView>('importStatus', { run: orgStart.id })
    expect(orgChecked.state).toBe('checked')
    expect(orgChecked.counts).toMatchObject({ create: 1 })
    expect(await admin.collection('organizationDomains').list({ where: { domain: d1 } })).toEqual([])

    await admin.action('importRun', { run: orgStart.id })
    await settle()
    const orgDone = await admin.action<ImportRunView>('importStatus', { run: orgStart.id })
    expect(orgDone.state).toBe('done')
    expect(orgDone.counts).toMatchObject({ created: 1 })
    expect(orgDone.canUndo).toBe(true)

    const [impOrg] = await admin.collection('organizations').list({ where: { primaryDomain: d1 }, limit: 1 })
    expect(impOrg?.customerNumber).toBe(cn1)

    const stopped = await admin.action<ImportRunView>('importStop', { run: orgStart.id })
    expect(stopped.state).toBe('done')
    await expect(admin.action('importContinue', { run: orgStart.id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S49] a file whose table starts below a title and an empty row is read from its column names, and the admin may pick another row', async () => {
    const file = await uploadCsv(admin, 'orgs.csv', csv([['Kunden – Stand Dezember'], [], ['Name', 'Domain', 'Industry', 'Country'], ['Title Row GmbH', domainOf('imp-title'), 'Tech', 'DE']]))
    const run = await admin.action<{ id: string; headerRow: number; columns: string[]; mapping: Record<string, number> }>('importStart', { target: 'organizations', file })
    expect(run).toMatchObject({ headerRow: 3, columns: ['Name', 'Domain', 'Industry', 'Country'], mapping: { name: 0 } })
    expect(await admin.action('importHeaderRow', { run: run.id, headerRow: 1 })).toMatchObject({ headerRow: 1, columns: ['Kunden – Stand Dezember'], mapping: {} })
  })

  it('[S39] imports people linking organizations by domain and name with customerNumber, source and legalBasis', async () => {
    const d1 = domainOf('imp-porg1')
    const org2Name = `Import Lookup ${unique('co')}`
    const o1 = await admin.action<{ id: string }>('upsertOrganization', { name: 'Lookup Domain Co', domain: d1 })
    const o2 = await admin.action<{ id: string }>('upsertOrganization', { name: org2Name })

    const e1 = emailOf('imp-p1')
    const e2 = emailOf('imp-p2')
    const cnPerson = `890${Math.floor(10000 + Math.random() * 80000)}`
    const peopleFile = await uploadCsv(
      admin,
      'people.csv',
      csv([
        ['Name', 'Email', 'Organization', 'Job title', 'Source', 'Legal Basis', 'Customer Number'],
        ['Paula Domain', e1, d1, 'CEO', 'Trade fair', 'legitimate_interest_prospect', ''],
        ['Peter Name', e2, org2Name, 'CTO', 'Website', 'contract', cnPerson],
      ]),
    )
    const pStart = await admin.action<{ id: string }>('importStart', { target: 'people', file: peopleFile })
    await admin.action('importCheck', { run: pStart.id })
    await settle()
    const pChecked = await admin.action<ImportRunView>('importStatus', { run: pStart.id })
    expect(pChecked.counts).toMatchObject({ create: 2 })

    await admin.action('importRun', { run: pStart.id })
    await settle()
    const pDone = await admin.action<ImportRunView>('importStatus', { run: pStart.id })
    expect(pDone.counts).toMatchObject({ created: 2 })

    const [paula] = await admin.collection('people').list({ where: { primaryEmail: e1 }, limit: 1 })
    const [peter] = await admin.collection('people').list({ where: { primaryEmail: e2 }, limit: 1 })
    expect(paula).toMatchObject({ organization: o1.id, source: 'Trade fair', legalBasis: 'legitimate_interest_prospect' })
    expect(peter).toMatchObject({ organization: o2.id, source: 'Website', legalBasis: 'contract', customerNumber: cnPerson })
  })

  it('[S40] imports deals with dry run and removes them cleanly on importUndo', async () => {
    const d1 = domainOf('imp-dorg')
    const e1 = emailOf('imp-dperson')
    await admin.action('upsertOrganization', { name: 'Deal Import Co', domain: d1 })
    await admin.action('upsertPerson', { name: 'Deal Contact', email: e1 })

    const dealTitle = `Imported Deal ${unique('d')}`
    const dealFile = await uploadCsv(
      admin,
      'deals.csv',
      csv([
        ['Title', 'Organization', 'Person', 'Amount', 'Currency'],
        [dealTitle, d1, e1, '75000', 'EUR'],
      ]),
    )
    const dStart = await admin.action<{ id: string }>('importStart', { target: 'deals', file: dealFile })
    await admin.action('importCheck', { run: dStart.id })
    await settle()
    await admin.action('importRun', { run: dStart.id })
    await settle()
    const dDone = await admin.action<ImportRunView>('importStatus', { run: dStart.id })
    expect(dDone.counts).toMatchObject({ created: 1 })
    expect((await admin.collection('deals').list({ where: { title: dealTitle } })).length).toBe(1)

    await admin.action('importUndo', { run: dStart.id })
    await settle()
    expect((await admin.collection('deals').list({ where: { title: dealTitle } })).length).toBe(0)
  })

  it('[S28] non-admin member is refused starting an import and cannot view another admin’s import runs', async () => {
    const file = await uploadCsv(admin, 'priv.csv', csv([['Name'], ['PrivateCo']]))
    const started = await admin.action<{ id: string }>('importStart', { target: 'organizations', file })

    const memberFile = await uploadCsv(member, 'm.csv', csv([['Name'], ['MemberCo']]))
    await expect(member.action('importStart', { target: 'organizations', file: memberFile })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('importStatus', { run: started.id })).rejects.toMatchObject({ status: 404 })
    expect(await member.collection('importRuns').get(started.id)).toBeNull()
  })

  it('[S47] imports organization phone, externalIds and parent matched by name/domain/externalId with undo', async () => {
    const parentExt = `hubspot:${unique('imp-par')}`
    const parentDom = domainOf('imp-parent')
    const parentName = `Holding ${unique('imp-p')}`
    const parentOrg = await admin.action<{ id: string }>('upsertOrganization', {
      name: parentName,
      domain: parentDom,
      externalIds: [parentExt],
    })

    const c1Ext = `hubspot:${unique('imp-c1')}`
    const c1ExtAlt = `product:${unique('imp-c1a')}`
    const names = [unique('Sub By Ext'), unique('Sub By Domain'), unique('Sub By Name')]

    const orgFile = await uploadCsv(
      admin,
      'orgs-extended.csv',
      csv([
        ['Name', 'Phone', 'External IDs', 'Parent organization'],
        [names[0]!, '+49 30 5550001', `${c1Ext}, ${c1ExtAlt}`, parentExt],
        [names[1]!, '+49 30 5550002', '', parentDom],
        [names[2]!, '', '', parentName],
      ]),
    )
    const oStart = await admin.action<{ id: string }>('importStart', { target: 'organizations', file: orgFile })
    await admin.action('importCheck', { run: oStart.id })
    await settle()
    const oChecked = await admin.action<ImportRunView>('importStatus', { run: oStart.id })
    expect(oChecked.counts).toMatchObject({ create: 3 })

    await admin.action('importRun', { run: oStart.id })
    await settle()
    const oDone = await admin.action<ImportRunView>('importStatus', { run: oStart.id })
    expect(oDone.counts).toMatchObject({ created: 3 })

    const subs = await admin.collection('organizations').list({ where: { name: { in: names } } })
    const [sub1, sub2, sub3] = names.map((n) => subs.find((o) => o.name === n))
    expect(sub1).toMatchObject({ phone: '+49 30 5550001', parent: parentOrg.id, externalIds: [c1Ext, c1ExtAlt].sort() })
    expect(sub2).toMatchObject({ phone: '+49 30 5550002', parent: parentOrg.id })
    expect(sub3).toMatchObject({ parent: parentOrg.id })

    await admin.action('importUndo', { run: oStart.id })
    await settle()
    expect(await admin.collection('organizationExternalIds').list({ where: { externalId: c1Ext } })).toEqual([])
  })

  it('[S48] imports person given/family name (deriving name), salutation, formOfAddress, language and externalIds with undo', async () => {
    const orgExt = `hubspot:${unique('imp-porg')}`
    const parentOrg = await admin.action<{ id: string }>('upsertOrganization', {
      name: `Org ${unique('imp-po')}`,
      externalIds: [orgExt],
    })

    const pExt = `hubspot:${unique('imp-per')}`
    const pEmail = emailOf('imp-maria')
    const peopleFile = await uploadCsv(
      admin,
      'people-extended.csv',
      csv([
        ['Given name', 'Family name', 'Salutation', 'Form of address', 'Language', 'Kind', 'Address', 'Email', 'External IDs', 'Organization'],
        ['Maria', 'Nowak', 'Frau', 'formal', 'de-de', 'private', 'Lindenallee 3, 10117 Berlin', pEmail, pExt, orgExt],
      ]),
    )
    const pStart = await admin.action<{ id: string }>('importStart', { target: 'people', file: peopleFile })
    await admin.action('importCheck', { run: pStart.id })
    await settle()
    const pChecked = await admin.action<ImportRunView>('importStatus', { run: pStart.id })
    expect(pChecked.counts).toMatchObject({ create: 1 })

    await admin.action('importRun', { run: pStart.id })
    await settle()
    const pDone = await admin.action<ImportRunView>('importStatus', { run: pStart.id })
    expect(pDone.counts).toMatchObject({ created: 1 })

    const [maria] = await admin.collection('people').list({ where: { primaryEmail: pEmail }, limit: 1 })
    expect(maria).toMatchObject({
      name: 'Maria Nowak',
      givenName: 'Maria',
      familyName: 'Nowak',
      salutation: 'Frau',
      formOfAddress: 'formal',
      language: 'de-DE',
      kind: 'private',
      address: 'Lindenallee 3, 10117 Berlin',
      externalIds: [pExt],
      organization: parentOrg.id,
    })

    await admin.action('importUndo', { run: pStart.id })
    await settle()
    expect(await admin.collection('personExternalIds').list({ where: { externalId: pExt } })).toEqual([])
  })

  it('"skip existing" leaves a person alone that the upsert would find by phone', async () => {
    const phone = `+49 40 ${Math.floor(1_000_000 + Math.random() * 8_000_000)}`
    const name = unique('Skip Phone')
    const existing = await admin.action<{ id: string }>('upsertPerson', { name, phone })
    const file = await uploadCsv(admin, 'skip.csv', csv([['Name', 'Phone', 'Source'], [name, phone, 'Fair']]))
    const run = await admin.action<{ id: string }>('importStart', { target: 'people', file })
    await admin.action('importCheck', { run: run.id, existing: 'skip' })
    await settle()
    const checked = await admin.action<ImportRunView>('importStatus', { run: run.id })
    expect(checked.counts).toMatchObject({ skip: 1 })
    await admin.action('importRun', { run: run.id })
    await settle()
    const person = await admin.collection('people').get(existing.id)
    expect(person?.source ?? null).toBeNull()
  })
})
