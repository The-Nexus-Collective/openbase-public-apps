import { describe, expect, it } from 'vitest'
import { as, BASE, client, describeCard, email, mailReady, settle, TEST_MAILBOX, tokenOf, upload, visitor, type SharedOpen } from './helpers'

type Import = { created: number; skipped: number; invalidRows: number[] }
type Summary = { status: string; card: string; recipients: number; counts: Record<string, number>; fields: string[]; missing: { key: string; recipients: number; fallback: string | null }[] }

async function campaignWith(names: [string, string][], extra: Record<string, unknown> = {}) {
  const { campaign, card } = await client.action<{ campaign: string; card: string }>('createCampaign', { name: `Grüße ${Date.now()}`, language: 'de' })
  const contacts = []
  for (const [first, company] of names) contacts.push(await client.collection('contacts').insert({ emailAddress: email(first.toLowerCase()), firstName: first, company, ...extra }))
  await client.action('setCampaignAudience', { campaign, contacts: contacts.map((c) => c.id), groups: [] })
  await client.collection('campaigns').update(campaign, { template: 'Liebe(r) {FIRST_NAME}, danke für das Jahr mit {COMPANY_NAME}!', fallbacks: { COMPANY_NAME: 'uns' } })
  return { campaign, card, contacts }
}

async function released(names: [string, string][]) {
  const made = await campaignWith(names)
  await client.action('releaseCampaign', { campaign: made.campaign, base: BASE, front: await upload('publications', 'front') })
  return made
}

const summary = (campaign: string) => client.action<Summary>('campaignSummary', { campaign })
const statusOf = async (campaign: string) => (await client.collection('campaigns').get(campaign))!.status

describe('campaigns', () => {
  it('[S22][S31] keeps contacts and campaigns to people with the Campaigns role and one contact per address', async () => {
    const address = email('unique')
    const contact = await client.collection('contacts').insert({ emailAddress: address, firstName: 'Una' })
    await expect(client.collection('contacts').insert({ emailAddress: address, firstName: 'Twice' })).rejects.toBeTruthy()
    const { campaign } = await client.action<{ campaign: string }>('createCampaign', { name: 'Intern' })
    expect(await client.collection('contacts').get(contact.id)).toMatchObject({ emailAddress: address })
    expect(await client.collection('campaigns').get(campaign)).toMatchObject({ id: campaign })

    const employee = as('employee')
    expect(await employee.collection('contacts').list().catch(() => [])).toHaveLength(0)
    expect(await employee.collection('campaigns').get(campaign).catch(() => null)).toBeNull()
    await expect(employee.action('campaignSummary', { campaign })).rejects.toMatchObject({ status: 404 })
    await expect(employee.collection('contacts').insert({ emailAddress: email('intruder') })).rejects.toBeTruthy()
  })

  it('[S23] imports contacts from CSV with their groups and own fields, skips known addresses and reports invalid rows', async () => {
    const a = email('anna')
    const b = email('ben')
    const group = `Kunden ${Date.now()}`
    const csv = `E-Mail;Vorname;Nachname;Firma;Sprache;Kunde seit;Gruppen\n${a};Anna;Weber;Weber GmbH;de;2019;${group}|VIP ${group}\n${b};Ben;Kurz;;en;;\nkaputt;X;;;;;\n${a};Anna;Doppelt;;;;`
    const file = await client.files.upload(new Blob([csv], { type: 'text/csv' }), { collection: 'imports', field: 'file', name: 'kontakte.csv' })
    const result = await client.action<Import>('importContacts', { file, group: `Alle ${group}` })
    expect(result).toEqual({ created: 2, skipped: 1, invalidRows: [4] })
    const [imported] = await client.collection('imports').list({ orderBy: { field: 'createdAt', direction: 'desc' }, limit: 1 })
    expect(imported).toMatchObject({ created: 2, skipped: 1, invalid: 1 })

    const [anna] = await client.collection('contacts').list({ where: { emailAddress: a } })
    expect(anna).toMatchObject({ firstName: 'Anna', lastName: 'Weber', company: 'Weber GmbH', language: 'de', values: { KUNDE_SEIT: '2019' } })
    expect(await client.collection('memberships').list({ where: { contact: anna!.id } })).toHaveLength(3)
  })

  it('[S23] skips an address that is already a contact', async () => {
    const a = email('known')
    await client.collection('contacts').insert({ emailAddress: a, firstName: 'Kai' })
    expect(await client.action<Import>('importContacts', { csv: `email\n${a}` })).toMatchObject({ created: 0, skipped: 1 })
  })

  it('[S23] refuses a file without an email column', async () => {
    await expect(client.action('importContacts', { csv: 'name\nAnna' })).rejects.toMatchObject({ code: 'no_email_column' })
  })

  it('[S23] refuses an empty file', async () => {
    await expect(client.action('importContacts', { csv: 'email\n' })).rejects.toMatchObject({ code: 'empty' })
  })

  it('[S23] moves contacts in and out of a group', async () => {
    const group = await client.collection('groups').insert({ name: `VIP ${Date.now()}` })
    const anna = await client.collection('contacts').insert({ emailAddress: email('anna'), firstName: 'Anna' })
    const ben = await client.collection('contacts').insert({ emailAddress: email('ben'), firstName: 'Ben' })
    await client.action('setGroupMembers', { group: group.id, add: [anna.id], remove: [] })
    expect(await client.action('setGroupMembers', { group: group.id, add: [ben.id], remove: [anna.id] })).toEqual({ added: 1, removed: 1 })
    expect((await client.collection('memberships').list({ where: { group: group.id } })).map((m) => m.contact)).toEqual([ben.id])
  })

  it('[S23] deletes a group and keeps its contacts', async () => {
    const group = await client.collection('groups').insert({ name: `VIP ${Date.now()}` })
    const ben = await client.collection('contacts').insert({ emailAddress: email('ben'), firstName: 'Ben' })
    await client.action('setGroupMembers', { group: group.id, add: [ben.id], remove: [] })
    await client.action('deleteGroup', { group: group.id })
    expect(await client.collection('groups').get(group.id)).toBeNull()
    expect(await client.collection('contacts').get(ben.id)).toBeTruthy()
  })

  it('[S23] deletes contacts with their group memberships', async () => {
    const group = await client.collection('groups').insert({ name: `Kunden ${Date.now()}` })
    const anna = await client.collection('contacts').insert({ emailAddress: email('anna'), firstName: 'Anna' })
    await client.action('setGroupMembers', { group: group.id, add: [anna.id], remove: [] })
    expect(await client.action('deleteContacts', { contacts: [anna.id] })).toEqual({ deleted: 1 })
    expect(await client.collection('memberships').list({ where: { group: group.id } })).toHaveLength(0)
  })

  it('[S24] sets the audience from contacts and groups once each, with their values as they are now', async () => {
    const { campaign, card } = await client.action<{ campaign: string; card: string }>('createCampaign', { name: 'Sommer', format: 'a6_landscape', language: 'de' })
    expect(await describeCard(card)).toMatchObject({ campaign, format: 'a6_landscape', language: 'de' })
    const group = await client.collection('groups').insert({ name: `Partner ${Date.now()}` })
    const one = await client.collection('contacts').insert({ emailAddress: email('one'), firstName: 'Ole', values: { REGION: 'Nord' } })
    const two = await client.collection('contacts').insert({ emailAddress: email('two'), firstName: 'Tara' })
    await client.action('setGroupMembers', { group: group.id, add: [one.id, two.id], remove: [] })
    expect(await client.action('setCampaignAudience', { campaign, contacts: [one.id], groups: [group.id] })).toMatchObject({ recipients: 2 })

    await client.collection('contacts').update(one.id, { firstName: 'Olaf' })
    await client.collection('campaigns').update(campaign, { template: 'Hallo {FIRST_NAME} aus {REGION}!' })
    const s = await summary(campaign)
    expect(s).toMatchObject({ status: 'draft', card, recipients: 2, counts: { draft: 2 }, fields: ['FIRST_NAME', 'REGION'] })
    expect(s.missing).toEqual([{ key: 'REGION', recipients: 1, fallback: null }])
    const sends = await client.collection('sends').list({ where: { card } })
    expect(sends.find((x) => x.contact === one.id)!.values).toMatchObject({ FIRST_NAME: 'Ole', REGION: 'Nord' })
  })

  it('[S25] releases the links: the card is published and every back carries the message filled for that recipient', async () => {
    const draft = await campaignWith([['Mara', 'Acme'], ['Nils', '']])
    await expect(client.action('releaseCampaign', { campaign: draft.campaign, base: 'ftp://nope', front: await upload('publications', 'front') })).rejects.toMatchObject({ code: 'no_address' })
    await client.action('releaseCampaign', { campaign: draft.campaign, base: BASE, front: await upload('publications', 'front') })
    expect(await statusOf(draft.campaign)).toBe('released')
    const state = await describeCard(draft.card)
    expect(state.published?.expiresAt).toBeTruthy()
    const [mara, nils] = state.recipients
    expect((await visitor.action<SharedOpen>('sharedCard', { token: tokenOf(mara!.link) })).face.message).toBe('Liebe(r) Mara, danke für das Jahr mit Acme!')
    expect((await visitor.action<SharedOpen>('sharedCard', { token: tokenOf(nils!.link) })).face.message).toBe('Liebe(r) Nils, danke für das Jahr mit uns!')

    await expect(client.action('setCampaignAudience', { campaign: draft.campaign, contacts: [], groups: [] })).rejects.toMatchObject({ status: 409, code: 'released' })
    await expect(client.action('updateRecipient', { send: mara!.id, message: 'Later' })).rejects.toMatchObject({ status: 409, code: 'released' })
    await expect(client.action('releaseCampaign', { campaign: draft.campaign, base: BASE, front: await upload('publications', 'front') })).rejects.toMatchObject({ status: 409 })
  })

  it('[S26] sends a test mail, then the mails in batches only after consent, skipping who asked for no mail', async () => {
    const made = await released([['Ada', 'A'], ['Bo', 'B'], ['Cy', 'C']])
    await client.collection('contacts').update(made.contacts[2]!.id, { doNotEmail: true })
    await mailReady()
    const test = await client.action<{ to: string }>('sendTestMail', { campaign: made.campaign, base: BASE })
    expect(test.to).toBe(TEST_MAILBOX)
    await client.triggers.fire('sendBatch', `test:${made.campaign}`)
    await settle()
    expect((await client.collection('campaigns').get(made.campaign))!.testMail).toBe(`sent: ${TEST_MAILBOX}`)

    await expect(client.action('scheduleCampaign', { campaign: made.campaign, batchSize: '10', intervalMinutes: '15', consent: false })).rejects.toMatchObject({ code: 'no_consent' })
    const plan = await client.action<{ mails: number; suppressed: number; batches: number }>('scheduleCampaign', { campaign: made.campaign, batchSize: '10', intervalMinutes: '15', consent: true })
    expect(plan).toEqual({ mails: 2, suppressed: 1, batches: 1 })
    expect(await statusOf(made.campaign)).toBe('sending')
    expect((await client.collection('campaigns').get(made.campaign))!.consentAt).toBeTruthy()

    await client.triggers.fire('sendBatch', `batch:${made.campaign}:0`)
    await settle()
    expect((await summary(made.campaign)).counts).toMatchObject({ sent: 2, suppressed: 1 })
    expect(await statusOf(made.campaign)).toBe('done')
  })

  it('[S27] pauses, resumes and stops the batches still to come, and sends failed mails again', async () => {
    await mailReady()
    const made = await released([['Eva', 'E'], ['Finn', 'F'], ['Gil', 'G']])
    await client.action('scheduleCampaign', { campaign: made.campaign, batchSize: '10', intervalMinutes: '60', consent: true, startAt: new Date(Date.now() + 3_600_000).toISOString() })
    await expect(client.action('resumeCampaign', { campaign: made.campaign })).rejects.toMatchObject({ code: 'not_paused' })
    expect(await client.action('pauseCampaign', { campaign: made.campaign })).toEqual({ status: 'paused' })
    expect(await client.action('stopCampaign', { campaign: made.campaign })).toEqual({ status: 'stopped', cancelled: 3 })
    expect((await summary(made.campaign)).counts).toMatchObject({ cancelled: 3 })
    await expect(client.action('pauseCampaign', { campaign: made.campaign })).rejects.toMatchObject({ code: 'not_sending' })
    await expect(client.action('resumeCampaign', { campaign: made.campaign })).rejects.toMatchObject({ code: 'not_paused' })

    await expect(client.action('retryCampaign', { campaign: made.campaign })).rejects.toMatchObject({ code: 'not_sending' })

    const other = await released([['Hana', 'H']])
    await client.action('scheduleCampaign', { campaign: other.campaign, batchSize: '10', intervalMinutes: '15', consent: true, startAt: new Date(Date.now() + 3_600_000).toISOString() })
    expect(await client.action('pauseCampaign', { campaign: other.campaign })).toEqual({ status: 'paused' })
    expect(await client.action('resumeCampaign', { campaign: other.campaign })).toMatchObject({ status: 'sending', batches: 1 })
    await client.triggers.fire('sendBatch', `batch:${other.campaign}:0`)
    await settle()
    expect(await statusOf(other.campaign)).toBe('done')
    expect(await client.action('retryCampaign', { campaign: other.campaign })).toEqual({ retried: 0 })
  })

  it('[S28] lets a recipient unsubscribe from the link in the mail, and campaigns skip that address from then on', async () => {
    await mailReady()
    const made = await released([['Ida', 'I']])
    const [ida] = (await describeCard(made.card)).recipients
    await expect(visitor.action('unsubscribe', { token: 'nope' })).rejects.toMatchObject({ status: 404 })
    expect(await visitor.action('unsubscribe', { token: tokenOf(ida!.link) })).toEqual({ unsubscribed: true })
    expect(await visitor.action('unsubscribe', { token: tokenOf(ida!.link) })).toEqual({ unsubscribed: true })
    expect(await client.collection('optOuts').list({ where: { emailAddress: ida!.email! } })).toHaveLength(1)
    await expect(client.collection('optOuts').insert({ emailAddress: email('self'), at: new Date().toISOString() })).rejects.toBeTruthy()

    expect(await visitor.action<SharedOpen>('sharedCard', { token: tokenOf(ida!.link) })).toMatchObject({ locked: false })
    const plan = await client.action<{ mails: number; suppressed: number }>('scheduleCampaign', { campaign: made.campaign, batchSize: '10', intervalMinutes: '15', consent: true })
    expect(plan).toMatchObject({ mails: 0, suppressed: 1 })
  })

  it('[S29] deletes a campaign with its card and recipients and closes its links', async () => {
    const made = await released([['Jo', 'J']])
    const [jo] = (await describeCard(made.card)).recipients
    await client.action('deleteCampaign', { campaign: made.campaign })
    expect(await client.collection('campaigns').get(made.campaign)).toBeNull()
    expect(await client.collection('cards').get(made.card)).toBeNull()
    await expect(visitor.action('sharedCard', { token: tokenOf(jo!.link) })).rejects.toMatchObject({ status: 404 })
    await expect(client.action('deleteCard', { card: made.card })).rejects.toMatchObject({ status: 404 })
  })
})
