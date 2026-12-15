import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { as, day, hire, hr, people, settle, unique, erased, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Template = { id: string; title: string; roles: string[]; values: { key: string; required: boolean; value: string | null }[] }
type Templates = { available: boolean; templates: Template[] }
type Signing = { id: string; state: string; request?: string | null; document?: string | null; note?: string | null; title: string }
type Call = { action: string; input: Record<string, unknown> }
type File = { categories: { id: string; system: string | null }[]; documents: { id: string; category: string; sha256: string }[] }

const TEMPLATE = '5e1f0000-0000-4000-8000-0000000000c1'
const REQUEST = '5e1f0000-0000-4000-8000-0000000000d1'
const colleague = as('colleague')

const template = {
  id: TEMPLATE,
  title: 'Arbeitsvertrag DE',
  language: 'de',
  order: 'sequential',
  roles: ['Mitarbeiter:in', 'Firma'],
  values: [
    { key: 'employee.firstName', required: true },
    { key: 'employment.startDate', required: true },
    { key: 'personalDetails.privateCity', required: false },
    { key: 'contract.noticeWeeks', required: true },
  ],
}

/** The signing app as a fake holder: its templates, a request it answers, and the request's record once it ended. */
async function signingApp(record?: Record<string, unknown>) {
  return fakeHolder('signature-request@1', {
    records: record ? [{ id: REQUEST, title: 'Arbeitsvertrag', ...record }] : [],
    answers: { templates: { result: { templates: [template] } }, request: { result: { id: REQUEST } }, cancel: { result: { id: REQUEST } } },
  })
}

async function contractCategory(employee: string): Promise<string> {
  const file = await hr.action<File>('personnelFile', { employee })
  return file.categories.find((c) => c.system === 'contract')!.id
}

describe('sending documents to sign', () => {
  it('[S150] without a signing app HR is told there is none, and nothing is sent', async () => {
    const made = await hire({ firstName: 'Nora', lastName: unique('Ohne'), startDate: day(20) })
    expect(await hr.action<Templates>('signingTemplates', { employment: made.id })).toEqual({ available: false, templates: [], keys: [] })
  })

  it('[S151] HR sees the templates it may use with the values HR Core fills in, in the template’s language', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Paula', lastName: unique('Vertrag'), startDate: '2027-03-01' })
    await hr.action('savePersonalDetails', { employee: made.employee, privateCity: 'Leipzig' })
    const listed = await hr.action<Templates>('signingTemplates', { employment: made.id })
    expect(listed.available).toBe(true)
    const values = Object.fromEntries(listed.templates[0]!.values.map((v) => [v.key, v.value]))
    expect(values).toMatchObject({ 'employee.firstName': 'Paula', 'employment.startDate': '1. März 2027', 'personalDetails.privateCity': 'Leipzig', 'contract.noticeWeeks': null })
  })

  it('[S152] HR sends a template to sign with the missing values and a signer per role; the request carries HR Core’s values', async () => {
    const fake = await signingApp()
    const made = await hire({ firstName: 'Ida', lastName: unique('Senden'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const signers = [{ role: 'Mitarbeiter:in', name: 'Ida Senden', address: 'ida@example.com' }, { role: 'Firma', person: people.admin.id }]
    await expect(hr.action('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers })).rejects.toMatchObject({ status: 400 })
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers, values: { 'contract.noticeWeeks': '4' } })
    expect(sent).toMatchObject({ state: 'sent', title: 'Arbeitsvertrag' })
    expect(sent.request).toBeTruthy()
    const call = ((await fake.calls()) as Call[]).find((c) => c.action === 'request')
    expect(call?.input).toMatchObject({ template: TEMPLATE, reference: sent.id, signers, values: { 'employee.firstName': 'Ida', 'contract.noticeWeeks': '4' } })
  })

  it('[S153] a completed request whose signed PDF does not reach HR Core stays completed, so HR files it by hand; nothing half is filed', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Lena', lastName: unique('Signiert'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Lena', address: 'lena@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    const done = await signingApp({ reference: sent.id, completedAt: new Date().toISOString() })
    await done.raise('completed', done.refs[0]!)
    await settle()
    expect(await hr.collection('signings').get(sent.id)).toMatchObject({ state: 'completed' })
    const file = await hr.action<File>('personnelFile', { employee: made.employee })
    expect(file.documents).toEqual([])
  })

  it('[S154] a request that ended without signature shows so, with the reason, and nothing is filed', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Ole', lastName: unique('Abgelehnt'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Ole', address: 'ole@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    await signingApp({ reference: sent.id, endedAt: new Date().toISOString(), reason: 'Falsches Startdatum' })
    const [shown] = (await hr.action<{ signings: Signing[] }>('personSignings', { employee: made.employee })).signings
    expect(shown).toMatchObject({ id: sent.id, state: 'ended', note: 'Falsches Startdatum' })
    expect((await hr.action<File>('personnelFile', { employee: made.employee })).documents).toEqual([])
  })

  it('[S155] someone who is not HR of the person sends nothing and sees no templates, and nobody but the sender withdraws a request', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Kai', lastName: unique('Fremd'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    await expect(colleague.action('signingTemplates', { employment: made.id })).rejects.toBeTruthy()
    await expect(colleague.action('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'X', signers: [{ role: 'Firma', person: people.colleague.id }] })).rejects.toBeTruthy()
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Kai', address: 'kai@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    await expect(colleague.action('cancelSigning', { signing: sent.id })).rejects.toBeTruthy()
    expect(await colleague.collection('signings').get(sent.id)).toBeNull()
    expect(await hr.action<Signing>('cancelSigning', { signing: sent.id, reason: 'Neuer Entwurf' })).toMatchObject({ state: 'cancelled' })
  })

  it('[S156] HR of the person reads what was sent to sign for them, among the person’s signings', async () => {
    await signingApp()
    const made = await hire({ firstName: 'Mara', lastName: unique('Lesen'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const sent = await hr.action<Signing>('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'Arbeitsvertrag', signers: [{ role: 'Mitarbeiter:in', name: 'Mara', address: 'mara@example.com' }], values: { 'contract.noticeWeeks': '4' } })
    expect(await hr.collection('signings').get(sent.id)).toMatchObject({ title: 'Arbeitsvertrag' })
    expect((await hr.action<{ signings: Signing[] }>('personSignings', { employee: made.employee })).signings.map((s) => s.id)).toEqual([sent.id])
  })
})

describe('templates with the fields the workspace added, gender variants and many people at once', () => {
  const WORD_TEMPLATE = '5e1f0000-0000-4000-8000-0000000000c2'
  const wordTemplate = {
    id: WORD_TEMPLATE,
    title: 'Zusatzvereinbarung',
    language: 'de',
    order: 'sequential',
    roles: ['Mitarbeiter:in', 'Firma'],
    values: [
      { key: 'employee.lastName', required: true },
      { key: 'employee.forkliftSign', required: false },
      { key: 'employee.firstAidSign', required: false },
      { key: 'employment.signGroup', required: false },
      { key: 'employee.gender', required: false },
      { key: 'contract.bonus', required: true },
    ],
  }
  const member = as('member')

  async function signingAppWith() {
    return fakeHolder('signature-request@1', {
      records: [],
      answers: { templates: { result: { templates: [template, wordTemplate] } }, request: { result: { id: REQUEST } }, cancel: { result: { id: REQUEST } } },
    })
  }

  const valuesOf = (listed: Templates) => Object.fromEntries(listed.templates.find((x) => x.id === WORD_TEMPLATE)!.values.map((v) => [v.key, v.value]))

  it('[S157] fields the workspace added fill a template like HR Core’s own, by their key, as text in the template’s language', async () => {
    await hr.defineCustomField({ collection: 'employees', key: 'forkliftSign', type: 'enum', label: 'Staplerschein', options: [{ value: 'b', label: 'Class B', labels: { de: 'Klasse B' } }] })
    await hr.defineCustomField({ collection: 'employees', key: 'firstAidSign', type: 'boolean', label: 'First aider' })
    await signingAppWith()
    const made = await hire({ firstName: 'Fritz', lastName: unique('Stapler'), startDate: day(-10) })
    await hr.collection('employees').update(made.employee, { $forkliftSign: 'b', $firstAidSign: true })
    const listed = await hr.action<Templates & { keys: { key: string; label: string | null }[] }>('signingTemplates', { employment: made.id })
    expect(valuesOf(listed)).toMatchObject({ 'employee.forkliftSign': 'Klasse B', 'employee.firstAidSign': 'Ja', 'contract.bonus': null })
    expect(listed.keys).toEqual(expect.arrayContaining([{ key: 'employee.forkliftSign', label: 'Staplerschein' }, { key: 'employee.gender', label: null }]))
  })

  it('[S158] a value the sender may not read never reaches the document: no masked field, no gender', async () => {
    await hr.defineCustomField({ collection: 'employments', key: 'signGroup', type: 'string', label: 'Pay scale group', access: { read: ['role:hr'] } })
    const fake = await signingAppWith()
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Signier GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Signier'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const made = await hire({ firstName: 'Gina', lastName: unique('Maskiert'), legalEntity: entity.id, startDate: day(-10) })
      await hr.collection('employments').update(made.id, { $signGroup: 'E9' })
      await hr.action('savePersonalDetails', { employee: made.employee, gender: 'female' })
      await settle()
      expect(valuesOf(await hr.action<Templates>('signingTemplates', { employment: made.id }))).toMatchObject({ 'employment.signGroup': 'E9', 'employee.gender': 'female' })
      const seen = valuesOf(await member.action<Templates>('signingTemplates', { employment: made.id }))
      expect(seen['employment.signGroup']).toBeNull()
      expect(seen['employee.gender']).toBeNull()
      const category = await contractCategory(made.employee)
      await member.action('sendToSign', { employment: made.id, template: WORD_TEMPLATE, category, title: 'Zusatz', signers: [{ role: 'Mitarbeiter:in', name: 'Gina', address: 'gina@example.com' }], values: { 'contract.bonus': '500' } })
      const call = ((await fake.calls()) as Call[]).filter((c) => c.action === 'request').at(-1)
      const sent = Object.keys(call?.input.values as Record<string, string>)
      expect(sent).toContain('employee.lastName')
      expect(sent).not.toContain('employment.signGroup')
      expect(sent).not.toContain('employee.gender')
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S159] before sending to several people HR sees, per person, what is filled, what is missing and how they sign', async () => {
    await signingAppWith()
    const [withMail, without] = await Promise.all([
      hireNow({ firstName: 'Ana', lastName: unique('Plan'), workEmail: `${unique('ana').replace(' ', '.')}@example.com`, startDate: day(-5) }),
      hireNow({ firstName: 'Ben', lastName: unique('Plan'), startDate: day(-5) }),
    ])
    await settle()
    const category = await contractCategory(withMail.employee)
    const plan = await hr.action<{ people: { employment: string; allowed: boolean; values: Record<string, string | null>; missing: string[]; signsAs: string }[] }>('signingPlan', { employments: [withMail.id, without.id], template: WORD_TEMPLATE, category })
    const [a, b] = plan.people
    expect(a).toMatchObject({ employment: withMail.id, allowed: true, signsAs: 'address', missing: ['contract.bonus'] })
    expect(a?.values['employee.lastName']).toMatch(/^Plan/)
    expect(b).toMatchObject({ employment: without.id, signsAs: 'none' })
    expect((await hr.action<typeof plan>('signingPlan', { employments: [withMail.id], template: WORD_TEMPLATE, values: { 'contract.bonus': '300' } })).people[0]?.missing).toEqual([])
    await expect(as('colleague').action('signingPlan', { employments: [withMail.id], template: WORD_TEMPLATE })).rejects.toMatchObject({ status: 403 })
  })

  it('[S160] HR sends one template to several people, one request each with their own values; who cannot get it is named with the reason, the others get it', async () => {
    const fake = await signingAppWith()
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Viele GmbH') })
    const other = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Andere GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Viele'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const [ana, ben, cleo] = await Promise.all([
        hireNow({ firstName: 'Ana', lastName: unique('Viele'), workEmail: `${unique('ana').replace(' ', '.')}@example.com`, legalEntity: entity.id, startDate: day(-5) }),
        hireNow({ firstName: 'Ben', lastName: unique('Viele'), legalEntity: entity.id, startDate: day(-5) }),
        hireNow({ firstName: 'Cleo', lastName: unique('Fremd'), workEmail: `${unique('cleo').replace(' ', '.')}@example.com`, legalEntity: other.id, startDate: day(-5) }),
      ])
      await settle()
      const category = await contractCategory(ana.employee)
      const before = ((await fake.calls()) as Call[]).filter((c) => c.action === 'request').length
      const res = await member.action<{ sent: number; failed: number; outcomes: { employment: string; status: string; code?: string; signing?: string }[] }>('sendToSignMany', {
        employments: [ana.id, ben.id, cleo.id],
        template: WORD_TEMPLATE,
        category,
        title: 'Zusatzvereinbarung',
        signers: [{ role: 'Mitarbeiter:in', self: true }, { role: 'Firma', person: people.admin.id }],
        values: { 'contract.bonus': '500', 'employee.lastName': 'Nicht so' },
      })
      expect(res).toMatchObject({ sent: 1, failed: 2 })
      const by = Object.fromEntries(res.outcomes.map((o) => [o.employment, o]))
      expect(by[ana.id]).toMatchObject({ status: 'sent' })
      expect(by[ben.id]).toMatchObject({ status: 'failed', code: 'signerUnreachable' })
      expect(by[cleo.id]).toMatchObject({ status: 'failed' })
      const requests = ((await fake.calls()) as Call[]).filter((c) => c.action === 'request')
      expect(requests.length - before).toBe(1)
      const call = requests.at(-1)!
      // The person's own value wins over the one given for everyone.
      expect(call.input).toMatchObject({ reference: by[ana.id]!.signing, values: { 'contract.bonus': '500' }, signers: [{ role: 'Mitarbeiter:in' }, { role: 'Firma', person: people.admin.id }] })
      expect((call.input.values as Record<string, string>)['employee.lastName']).toMatch(/^Viele/)
      expect((call.input.signers as { address?: string }[])[0]?.address).toMatch(/@example\.com$/)
      expect(await hr.collection('signings').list({ where: { employee: ben.employee } })).toEqual([])
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  type Preview = { id: string; state: string; file?: { id: string; name: string } | null; employee: string; sentBy: string }
  const HOLDER_PREVIEW = '5e1f0000-0000-4000-8000-0000000000e1'

  /** A PDF of HR Core's own, granted for the test person: what the signing app answers as the filled document. */
  async function pdfGrant(employee: string, by = hr): Promise<unknown> {
    const category = await contractCategory(employee)
    const file = await hr.files.upload(new Blob(['%PDF-1.4 preview'], { type: 'application/pdf' }), { collection: 'personnelDocuments', field: 'file', name: 'Zusatz.pdf' })
    const doc = await hr.action<{ id: string }>('addDocument', { employee, category, title: unique('Vorlage'), file })
    // A grant is for one person: the signing app answers each caller with their own.
    return by.files.grant({ collection: 'personnelDocuments', id: doc.id, field: 'file' })
  }

  async function previewApp(answer: Record<string, unknown>) {
    return fakeHolder('signature-request@1', {
      records: [],
      answers: { templates: { result: { templates: [template, wordTemplate] } }, request: { result: { id: REQUEST } }, preview: { result: answer } },
    })
  }

  it('[S313] a send no one could sign is refused with a code of its own, which the dialogs translate (OPEN-311)', async () => {
    const roleless = { ...template, id: '5e1f0000-0000-4000-8000-0000000000c3', title: 'Ohne Rollen', roles: [] as string[] }
    const fake = await fakeHolder('signature-request@1', { answers: { templates: { result: { templates: [template, roleless] } }, request: { result: { id: REQUEST } } } })
    const made = await hire({ firstName: 'Rolf', lastName: unique('Rollen'), startDate: day(30) })
    const category = await contractCategory(made.employee)
    const values = { 'contract.noticeWeeks': '4' }
    await expect(hr.action('sendToSign', { employment: made.id, template: roleless.id, category, title: 'X', signers: [], values })).rejects.toMatchObject({ status: 400, code: 'templateNoSigner' })
    await expect(hr.action('sendToSignMany', { employments: [made.id], template: roleless.id, category, title: 'X', signers: [] })).rejects.toMatchObject({ status: 400, code: 'templateNoSigner' })
    await expect(hr.action('sendToSign', { employment: made.id, template: TEMPLATE, category, title: 'X', signers: [], values })).rejects.toMatchObject({ status: 400, code: 'noSigner' })
    await expect(hr.action('sendToSignMany', { employments: [made.id], template: TEMPLATE, category, title: 'X', signers: [] })).rejects.toMatchObject({ status: 400, code: 'noSigner' })
    expect(((await fake.calls()) as Call[]).filter((c) => c.action === 'request')).toHaveLength(0)
  })

  it('[S161] HR looks at the filled document of one person before sending; only they read the copy, the next preview replaces it and sending removes it', async () => {
    const made = await hire({ firstName: 'Pia', lastName: unique('Vorschau'), startDate: day(-5) })
    const fake = await previewApp({ preview: HOLDER_PREVIEW, status: 'ready', file: await pdfGrant(made.employee) })
    const category = await contractCategory(made.employee)
    const shown = await hr.action<Preview>('previewSigning', { employment: made.id, template: WORD_TEMPLATE, category, defaults: { 'contract.bonus': '200', 'employee.lastName': 'Nicht so' } })
    expect(shown).toMatchObject({ state: 'ready', employee: made.employee, sentBy: people.admin.id })
    expect(shown.file?.name).toBe('Zusatz.pdf')
    const call = ((await fake.calls()) as Call[]).filter((c) => c.action === 'preview').at(-1)
    expect(call?.input).toMatchObject({ template: WORD_TEMPLATE, values: { 'contract.bonus': '200' } })
    expect((call?.input.values as Record<string, string>)['employee.lastName']).toMatch(/^Vorschau/)
    await expect(as('colleague').action('previewSigning', { employment: made.id, template: WORD_TEMPLATE })).rejects.toBeTruthy()
    expect(await as('colleague').collection('signingPreviews').get(shown.id)).toBeNull()
    const again = await hr.action<Preview>('previewSigning', { employment: made.id, template: WORD_TEMPLATE })
    expect((await hr.collection('signingPreviews').list({ where: { employee: made.employee } })).map((p) => p.id)).toEqual([again.id])
    await hr.action('sendToSign', { employment: made.id, template: WORD_TEMPLATE, category, title: 'Zusatz', signers: [{ role: 'Mitarbeiter:in', name: 'Pia', address: 'pia@example.com' }], values: { 'contract.bonus': '200' } })
    expect(await hr.collection('signingPreviews').list({ where: { employee: made.employee } })).toEqual([])
  })

  it('[S162] a Word template’s preview waits for its PDF, then HR Core keeps the copy; a person who is deleted takes their previews along', async () => {
    const made = await hire({ firstName: 'Wim', lastName: unique('Wandeln'), startDate: day(-5) })
    await previewApp({ preview: HOLDER_PREVIEW, status: 'converting' })
    const waiting = await hr.action<Preview>('previewSigning', { employment: made.id, template: WORD_TEMPLATE })
    expect(waiting.state).toBe('converting')
    const fake = await previewApp({ preview: HOLDER_PREVIEW, status: 'ready', file: await pdfGrant(made.employee) })
    const ready = await hr.action<Preview>('refreshSigningPreview', { preview: waiting.id })
    expect(ready).toMatchObject({ id: waiting.id, state: 'ready' })
    expect(((await fake.calls()) as Call[]).filter((c) => c.action === 'preview').at(-1)?.input).toEqual({ preview: HOLDER_PREVIEW })
    await expect(as('colleague').action('refreshSigningPreview', { preview: waiting.id })).rejects.toBeTruthy()
  })

  it('[S163] a person who is deleted takes every preview made for them along, also those someone else made', async () => {
    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Alt GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Alt'), people: [people.member.id], legalEntities: [entity.id], personalDetails: true, deletion: true })
    try {
      const old = await hire({ firstName: 'Olaf', lastName: unique('Alt'), legalEntity: entity.id, startDate: day(-5000), exitDate: day(-4500) })
      await previewApp({ preview: HOLDER_PREVIEW, status: 'ready', file: await pdfGrant(old.employee, member) })
      const theirs = await member.action<Preview>('previewSigning', { employment: old.id, template: WORD_TEMPLATE })
      const mine = await hr.action<Preview>('previewSigning', { employment: old.id, template: WORD_TEMPLATE })
      expect(theirs.state).toBe('ready')
      await hr.action('deletePerson', { employee: old.employee })
      await settle()
      expect(await erased(old.employee)).toBe(true)
      expect(await member.collection('signingPreviews').get(theirs.id)).toBeNull()
      expect(await hr.collection('signingPreviews').get(mine.id)).toBeNull()
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })
})
