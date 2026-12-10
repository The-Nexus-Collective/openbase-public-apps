import { beforeAll, describe, expect, it } from 'vitest'
import { fingerprintOf } from '../shared/synced'
import { as, day, hire, hr, people, personOf, settle, unique, type Hired } from './helpers'

type Category = { id: string; system: string | null; canAdd: boolean }
type Doc = { id: string; sha256: string; category: string; acknowledgedAt: string | null; canRemove: boolean; canReview?: boolean; toReview: boolean; validUntil: string | null; deleteFrom: string | null }
type File = { categories: Category[]; documents: Doc[]; manage: boolean; self: boolean }
type Listed = { documents: (Doc & { name: string })[] }

const colleague = as('colleague')
const manager = as('manager')
const employee = as('employee')

type Client = typeof hr

async function upload(client: Client, text: string, name = 'document.pdf') {
  return client.files.upload(new Blob([text], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name })
}

async function category(settings: Record<string, unknown>): Promise<string> {
  return (await hr.action<{ id: string }>('saveDocumentCategory', { name: unique('Kategorie'), ...settings })).id
}

async function file(client: Client, employee: string, category: string, extra: Record<string, unknown> = {}): Promise<Doc> {
  const text = `%PDF-1.4 ${unique('content')}`
  return client.action<Doc>('addDocument', { employee, category, title: unique('Dokument'), file: await upload(client, text), ...extra })
}

beforeAll(async () => {
  await personOf('colleague')
})

describe('the personnel file', () => {
  // Each test file starts in an empty environment: the first hire pays for setting it up, outside any test's time.
  beforeAll(() => personOf('colleague'), 60_000)

  it('[S108] every workspace starts with the system categories; HR files a document and its SHA-256 is kept', async () => {
    const dev = await personOf('colleague')
    const own = await hr.action<File>('personnelFile', { employee: dev.employee })
    expect(own.manage).toBe(true)
    expect(own.categories.map((c) => c.system).filter(Boolean)).toEqual(expect.arrayContaining(['contract', 'reference', 'payroll', 'identity', 'qualification', 'health', 'correspondence', 'other']))
    const contract = own.categories.find((c) => c.system === 'contract')!
    const text = `%PDF-1.4 ${unique('Arbeitsvertrag')}`
    const doc = await hr.action<Doc>('addDocument', { employee: dev.employee, category: contract.id, title: 'Employment contract', date: day(-30), file: await upload(hr, text, 'contract.pdf') })
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    expect(doc.sha256).toBe([...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''))
    const after = await hr.action<File>('personnelFile', { employee: dev.employee })
    expect(after.documents.map((d) => d.id)).toContain(doc.id)
  })

  it('[S109] the category decides who besides HR reads a document: the person, their managers, nobody', async () => {
    const [dev, shown, forManagers, hidden] = await Promise.all([
      (async () => {
        const boss = await personOf('manager')
        const made = await personOf('colleague', { manager: boss.employee })
        await hr.action('assign', { employment: made.id, validFrom: day(0), manager: boss.employee })
        return made
      })(),
      category({ person: 'read' }),
      category({ person: 'none', managers: true }),
      category({ person: 'none' }),
    ])
    await settle()
    const [a, b, c] = await Promise.all([file(hr, dev.employee, shown), file(hr, dev.employee, forManagers), file(hr, dev.employee, hidden)])
    const read = (client: Client, doc: { id: string }) => client.collection('personnelDocuments').get(doc.id)
    expect(await Promise.all([a, b, c].map((d) => read(colleague, d)))).toEqual([expect.anything(), null, null])
    expect(await Promise.all([a, b, c].map((d) => read(manager, d)))).toEqual([null, expect.anything(), null])
    await expect(colleague.action('addDocument', { employee: dev.employee, category: shown, title: 'Mine', file: await upload(colleague, '%PDF mine') })).rejects.toMatchObject({ status: 403 })
    await expect(manager.action('removeDocument', { document: b.id })).rejects.toMatchObject({ status: 403 })

    await hr.action('saveDocumentCategory', { category: hidden, person: 'read' })
    expect(await colleague.collection('personnelDocuments').get(c.id)).not.toBeNull()
    await hr.action('updateDocument', { document: a.id, category: forManagers })
    expect(await colleague.collection('personnelDocuments').get(a.id)).toBeNull()
    expect(await manager.collection('personnelDocuments').get(a.id)).not.toBeNull()
  })

  it('[S110] the person adds documents to categories that let them upload and deletes only those', async () => {
    const dev = await personOf('colleague')
    const upload_ = await category({ person: 'upload' })
    const read = await category({ person: 'read' })
    const mine = await file(colleague, dev.employee, upload_)
    expect(await hr.collection('personnelDocuments').get(mine.id)).toMatchObject({ source: 'person', addedBy: people.colleague.id })
    await expect(file(colleague, dev.employee, read)).rejects.toMatchObject({ status: 403 })
    const theirs = await file(hr, dev.employee, upload_)
    const seen = await colleague.action<File>('personnelFile', { employee: dev.employee })
    expect(seen.manage).toBe(false)
    expect(seen.categories.find((c) => c.id === upload_)?.canAdd).toBe(true)
    expect(seen.categories.find((c) => c.id === read)?.canAdd).toBe(false)
    expect(seen.documents.find((d) => d.id === mine.id)?.canRemove).toBe(true)
    expect(seen.documents.find((d) => d.id === theirs.id)?.canRemove).toBe(false)
    await expect(colleague.action('removeDocument', { document: theirs.id })).rejects.toMatchObject({ status: 403 })
    await colleague.action('removeDocument', { document: mine.id })
    expect(await hr.collection('personnelDocuments').get(mine.id)).toBeNull()
  })

  it('[S111][S133] health documents: only HR with the personal-details right, never managers', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Gesund GmbH') })
    const boss = await personOf('manager')
    const sick = await hire({ firstName: 'Hanna', lastName: unique('Krank'), legalEntity: entity.id, manager: boss.employee, startDate: day(-100) })
    const health = await category({ person: 'read', managers: true, health: true })
    const plain = await category({ person: 'none' })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Gesund'), people: [people.employee.id], legalEntities: [entity.id] })
    try {
      await settle()
      const note = await file(hr, sick.employee, health)
      const letter = await file(hr, sick.employee, plain)
      await settle()
      expect(await manager.collection('personnelDocuments').get(note.id)).toBeNull()
      expect(await employee.collection('personnelDocuments').get(letter.id)).not.toBeNull()
      expect(await employee.collection('personnelDocuments').get(note.id)).toBeNull()
      await expect(file(employee, sick.employee, health)).rejects.toMatchObject({ status: 403 })
      await hr.action('saveHrTeam', { team: team.id, personalDetails: true })
      await settle()
      expect(await employee.collection('personnelDocuments').get(note.id)).not.toBeNull()
      await file(employee, sick.employee, health)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
    }
  })

  it('[S112] the person is told about a new document they see and confirms reading it when asked; HR sees who has not', async () => {
    const dev = await personOf('colleague')
    const shown = await category({ person: 'read' })
    const about = async (id: string) => (await colleague.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === id)
    const doc = await file(hr, dev.employee, shown, { acknowledge: true })
    expect(await about(doc.id)).toHaveLength(1)
    const waiting = await hr.action<Listed>('documentList', { unconfirmed: true, employee: dev.employee })
    expect(waiting.documents.map((d) => d.id)).toContain(doc.id)
    expect(waiting.documents.find((d) => d.id === doc.id)?.name).toBeTruthy()
    await expect(hr.action('acknowledgeDocument', { document: doc.id })).rejects.toMatchObject({ status: 403 })
    const read = await colleague.action<Doc>('acknowledgeDocument', { document: doc.id })
    expect(read.acknowledgedAt).toBeTruthy()
    expect((await hr.action<Listed>('documentList', { unconfirmed: true, employee: dev.employee })).documents.map((d) => d.id)).not.toContain(doc.id)
    const quiet = await file(hr, dev.employee, shown, { notify: false })
    expect(await about(quiet.id)).toHaveLength(0)
    await expect(colleague.action('documentList', {})).rejects.toMatchObject({ status: 403 })
  })

  it('[S113] a category may keep its documents for a period of its own; HR deletes them when due unless one is kept', async () => {
    const dev = await personOf('colleague')
    const yearly = await category({ person: 'none', retentionYears: 1, retentionFrom: 'document' })
    const old = await file(hr, dev.employee, yearly, { date: day(-1000) })
    const kept = await file(hr, dev.employee, yearly, { date: day(-1000) })
    const fresh = await file(hr, dev.employee, yearly, { date: day(0) })
    await hr.action('updateDocument', { document: kept.id, keep: true, keepReason: 'Dispute at the labour court' })
    const due = (await hr.action<Listed>('documentsDue', {})).documents.map((d) => d.id)
    expect(due).toContain(old.id)
    expect(due).not.toContain(kept.id)
    expect(due).not.toContain(fresh.id)
    await expect(hr.action('deleteDueDocuments', { documents: [old.id, fresh.id] })).rejects.toMatchObject({ status: 409 })
    await hr.action('deleteDueDocuments', { documents: [old.id] })
    expect(await hr.collection('personnelDocuments').get(old.id)).toBeNull()
    await expect(hr.action('removeDocument', { document: kept.id })).rejects.toMatchObject({ status: 409 })
    await expect(colleague.action('documentsDue', {})).rejects.toMatchObject({ status: 403 })
  })

  it('[S114] reducing a former person removes their documents except kept ones and longer periods; deleting waits for kept ones', async () => {
    const [mid, old, plain, longer] = await Promise.all([
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Mara', lastName: unique('Akte'), startDate: day(-2600) }),
      hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Otto', lastName: unique('Akte'), startDate: day(-5000), exitDate: day(-4500) }),
      category({ person: 'none' }),
      category({ person: 'none', retentionYears: 10 }),
    ])
    await hr.action('endEmployment', { employment: mid.id, exitDate: day(-1900), exitType: 'resignation' })
    await settle()
    const [gone, stays, kept, held] = await Promise.all([file(hr, mid.employee, plain), file(hr, mid.employee, longer), file(hr, mid.employee, plain), file(hr, old.employee, plain)])
    await Promise.all([kept, held].map((d) => hr.action('updateDocument', { document: d.id, keep: true })))
    await hr.action('reducePerson', { employee: mid.employee })
    expect(await hr.collection('personnelDocuments').get(gone.id)).toBeNull()
    expect(await hr.collection('personnelDocuments').get(stays.id)).not.toBeNull()
    expect(await hr.collection('personnelDocuments').get(kept.id)).not.toBeNull()

    await expect(hr.action('deletePerson', { employee: old.employee })).rejects.toMatchObject({ status: 409 })
    expect(await hr.collection('employments').get(old.id)).not.toBeNull()
    await hr.action('updateDocument', { document: held.id, keep: false })
    await hr.action('deletePerson', { employee: old.employee })
    expect(await hr.collection('personnelDocuments').get(held.id)).toBeNull()
  })

  it('[S115] HR of the whole company keeps the categories; one with documents or a system one is archived, not deleted', async () => {
    const dev = await personOf('colleague')
    await expect(colleague.action('saveDocumentCategory', { name: 'Mine' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveDocumentCategory', {})).rejects.toMatchObject({ status: 400 })
    const used = await category({ person: 'read' })
    const empty = await category({ person: 'read' })
    await file(hr, dev.employee, used)
    await expect(hr.action('deleteDocumentCategory', { category: used })).rejects.toMatchObject({ status: 409 })
    await hr.action('deleteDocumentCategory', { category: empty })
    const system = (await hr.action<File>('personnelFile', { employee: dev.employee })).categories.find((c) => c.system === 'other')!
    await expect(hr.action('deleteDocumentCategory', { category: system.id })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveDocumentCategory', { category: used, archived: true })
    await expect(file(hr, dev.employee, used)).rejects.toMatchObject({ status: 409 })
    const health = await hr.action<{ managers: boolean }>('saveDocumentCategory', { name: unique('Gesundheit'), managers: true, health: true })
    expect(health.managers).toBe(false)
    const listed = await colleague.action<{ categories: { id: string; archived: boolean }[] }>('documentCategoryList', {})
    expect(listed.categories.find((c) => c.id === used)?.archived).toBe(true)
  })

  it('[S116] the copy of a person’s data lists the documents they read, without the files', async () => {
    const dev = await personOf('colleague')
    const shown = await category({ person: 'read' })
    const hidden = await category({ person: 'none' })
    const a = await file(hr, dev.employee, shown, { title: unique('Zeugnis') })
    await file(hr, dev.employee, hidden, { title: unique('Intern') })
    const own = await colleague.action<{ documents: { title: string; sha256: string }[] }>('personData', { employee: dev.employee })
    const titles = own.documents.map((d) => d.sha256)
    expect(titles).toContain(a.sha256)
    expect((await hr.action<{ documents: unknown[] }>('personData', { employee: dev.employee })).documents.length).toBeGreaterThan(own.documents.length)
  })

  it('[S117] HR lists documents across people by category and title; nobody else does', async () => {
    const a = await personOf('colleague')
    const b = await hire({ firstName: 'Bea', lastName: unique('Liste'), startDate: day(-50) })
    const one = await category({ person: 'none' })
    const two = await category({ person: 'none' })
    const word = unique('Zertifikat').replace(' ', '')
    const x = await file(hr, a.employee, one, { title: `${word} A` })
    const y = await file(hr, b.employee, one, { title: 'Something else' })
    const z = await file(hr, b.employee, two, { title: `${word} B` })
    const inOne = (await hr.action<Listed>('documentList', { category: one })).documents
    expect(inOne.map((d) => d.id).sort()).toEqual([x.id, y.id].sort())
    expect(inOne.every((d) => d.name)).toBe(true)
    expect((await hr.action<Listed>('documentList', { query: word })).documents.map((d) => d.id).sort()).toEqual([x.id, z.id].sort())
    await expect(as('member').action('documentList', { category: one })).rejects.toMatchObject({ status: 403 })
  })

  it('[S118] a document that expires reminds its readers before and after, once, unless a later one renewed it', async () => {
    const dev = await personOf('colleague')
    const shown = await category({ person: 'read' })
    const about = async (id: string) => (await colleague.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === id)
    await expect(file(hr, dev.employee, shown, { date: day(0), validUntil: day(-1) })).rejects.toMatchObject({ status: 400 })
    const soon = await file(hr, dev.employee, shown, { date: day(-300), validUntil: day(60), notify: false })
    const expired = await file(hr, dev.employee, await category({ person: 'read' }), { date: day(-400), validUntil: day(-1), notify: false })
    const other = await category({ person: 'read' })
    const replaced = await file(hr, dev.employee, other, { date: day(-400), validUntil: day(-1), notify: false })
    const renewal = await file(hr, dev.employee, other, { date: day(-2), validUntil: day(700), notify: false })
    await hr.triggers.fire('daily')
    await settle()
    await hr.triggers.fire('daily')
    await settle()
    expect(await about(soon.id)).toHaveLength(1)
    expect(await about(expired.id)).toHaveLength(1)
    expect(await about(replaced.id)).toHaveLength(0)
    expect(await about(renewal.id)).toHaveLength(0)
    const listed = (await hr.action<Listed>('documentList', { expiring: true, employee: dev.employee })).documents.map((d) => d.id)
    expect(listed).toEqual(expect.arrayContaining([soon.id, expired.id]))
    expect(listed).not.toContain(replaced.id)
    expect(listed).not.toContain(renewal.id)
    expect((await hr.action<{ categories: { id: string; expiryNoticeDays: number }[] }>('documentCategoryList', {})).categories.find((c) => c.id === shown)?.expiryNoticeDays).toBe(60)
  })

  it('[S119] the category sets how many days ahead an expiring document reminds', async () => {
    const dev = await personOf('colleague')
    const short = await category({ person: 'read', expiryNoticeDays: 10 })
    const doc = await file(hr, dev.employee, short, { date: day(-30), validUntil: day(60), notify: false })
    await hr.triggers.fire('daily')
    await settle()
    expect((await colleague.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === doc.id)).toHaveLength(0)
    expect((await hr.action<Listed>('documentList', { expiring: true, employee: dev.employee })).documents.map((d) => d.id)).not.toContain(doc.id)
    await expect(hr.action('updateDocument', { document: doc.id, validUntil: day(-31) })).rejects.toMatchObject({ status: 400 })
    await hr.action('updateDocument', { document: doc.id, validUntil: day(5) })
    expect((await hr.action<Listed>('documentList', { expiring: true, employee: dev.employee })).documents.map((d) => d.id)).toContain(doc.id)
  })

  it('[S120] HR is told about a document the person added and reviews it; accepted, only HR deletes it', async () => {
    const dev = await personOf('colleague')
    const upload_ = await category({ person: 'upload' })
    const mine = await file(colleague, dev.employee, upload_)
    const stored = await hr.collection('personnelDocuments').get(mine.id)
    if (!(stored?.hr ?? []).length) expect((await hr.notifications.list({ limit: 100 })).items.filter((n) => n.record.id === mine.id)).toHaveLength(1)
    expect((await hr.action<Listed>('documentList', { toReview: true, employee: dev.employee })).documents.map((d) => d.id)).toContain(mine.id)
    const before = await colleague.action<File>('personnelFile', { employee: dev.employee })
    expect(before.documents.find((d) => d.id === mine.id)).toMatchObject({ toReview: true, canRemove: true })
    expect((await hr.action<File>('personnelFile', { employee: dev.employee })).documents.find((d) => d.id === mine.id)?.canReview).toBe(true)
    await expect(colleague.action('reviewDocument', { document: mine.id, accept: true })).rejects.toMatchObject({ status: 403 })
    await hr.action('reviewDocument', { document: mine.id, accept: true })
    const after = await colleague.action<File>('personnelFile', { employee: dev.employee })
    expect(after.documents.find((d) => d.id === mine.id)).toMatchObject({ toReview: false, canRemove: false })
    expect((await hr.action<Listed>('documentList', { toReview: true, employee: dev.employee })).documents.map((d) => d.id)).not.toContain(mine.id)
    await expect(colleague.action('removeDocument', { document: mine.id })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('reviewDocument', { document: mine.id, accept: true })).rejects.toMatchObject({ status: 409 })
    const theirs = await file(hr, dev.employee, upload_)
    await expect(hr.action('reviewDocument', { document: theirs.id, accept: true })).rejects.toMatchObject({ status: 409 })
  })

  it('[S121] a document HR does not accept is deleted and the person reads why', async () => {
    const dev = await personOf('colleague')
    const upload_ = await category({ person: 'upload' })
    const mine = await file(colleague, dev.employee, upload_)
    await expect(hr.action('reviewDocument', { document: mine.id, accept: false })).rejects.toMatchObject({ status: 400 })
    const reason = unique('Bitte die Rückseite mit hochladen')
    await hr.action('reviewDocument', { document: mine.id, accept: false, reason })
    expect(await hr.collection('personnelDocuments').get(mine.id)).toBeNull()
    const told = (await colleague.notifications.list({ limit: 100 })).items.filter((n) => n.record.collection === 'directory' && n.body === reason)
    expect(told).toHaveLength(1)
  })

  it('[S109] a manager whose account is linked later reads the reports’ documents the category shows managers, without another round of follow-up on the reports', async () => {
    const forManagers = await category({ person: 'none', managers: true })
    const boss = await hire({ firstName: 'Bert', lastName: unique('Spät'), startDate: day(-200) })
    const dev = await hire({ firstName: 'Dana', lastName: unique('Spät'), startDate: day(-100), manager: boss.employee })
    const doc = await file(hr, dev.employee, forManagers)
    await settle()
    // A new person is noted as followed up from the hire on, so the first change of managers starts no round either.
    const before = await hr.collection('employees').get(dev.employee)
    expect(before?.syncedOf).toBe(fingerprintOf('employees', before as unknown as Record<string, unknown>))
    // The environment outlives a run and other tests link the test accounts; the guest's holder lends it for this test and gets it back.
    const [holder] = await hr.collection('employees').list({ where: { account: people.guest.id }, limit: 1 })
    try {
      if (holder) await hr.action('updatePerson', { employee: holder.id, account: null })
      await hr.action('updatePerson', { employee: boss.employee, account: people.guest.id })
      await settle()
      const after = await hr.collection('employees').get(dev.employee)
      expect(after?.managers).toEqual([people.guest.id])
      // HR Core keeps the managers and follows them up where it writes them: the report's own follow-up does not run again (OPEN-216).
      expect(after?.syncedOf).toBe(before?.syncedOf)
      expect((await hr.collection('personnelDocuments').get(doc.id))?.readers).toEqual([people.guest.id])
    } finally {
      await hr.action('updatePerson', { employee: boss.employee, account: null })
      if (holder) await hr.action('updatePerson', { employee: holder.id, account: people.guest.id })
      await settle()
    }
  })
})
