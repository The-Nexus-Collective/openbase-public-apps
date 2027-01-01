import { beforeAll, describe, expect, it } from 'vitest'
import { verifyPdf as verifyBytes } from '../server/pdfsign'
import { bytesOf, client, draft, email, guestSigns, send, settle, siteSettings, tokenOf, valuesFor, visitor, type Guest } from './helpers'

type Read = {
  document: { status: string; sha256: string | null; signedFile: { id: string } | null; certificate: { id: string } | null; reason: string | null }
  signers: Array<{ id: string; status: string; current: boolean; viewedAt: string | null; mailState: string | null; signedAt: string | null }>
  activity: Array<{ kind: string; detail: string | null }>
}

const read = (id: string) => client.action<Read>('readDocument', { document: id })

beforeAll(siteSettings)

describe('guests sign by mail link', () => {
  it('[S1] two guests sign in order; the signed PDF carries a valid signature and a completion certificate', async () => {
    const { id, signers } = await draft([
      { name: 'Ada Lovelace', address: email() },
      { name: 'Grace Hopper', address: email() },
    ])
    const sent = await send(id)
    expect(sent.status).toBe('sent')

    const [opened, first, second] = await Promise.all([read(id), tokenOf(id, signers[0]!.id), tokenOf(id, signers[1]!.id)])
    let doc = opened
    expect(doc.signers.map((s) => s.current)).toEqual([true, false])
    expect(doc.signers[0]!.mailState).toBe('sent')
    expect(doc.signers[1]!.mailState).toBeNull()

    const g = await guestSigns(first)
    expect(g.document.title).toBe('Service agreement')
    expect(g.blocked).toBeNull()
    expect(g.fields).toHaveLength(1)

    doc = await read(id)
    expect(doc.signers[0]).toMatchObject({ status: 'signed', current: false })
    expect(doc.signers[0]!.viewedAt).toBeTruthy()
    expect(doc.signers[1]).toMatchObject({ current: true, mailState: 'sent' })

    await guestSigns(second)
    doc = await read(id)
    expect(doc.document.status).toBe('completed')
    expect(doc.document.signedFile).toBeTruthy()
    expect(doc.document.certificate).toBeTruthy()
    expect(doc.document.sha256).toMatch(/^[0-9a-f]{64}$/)
    const kinds = doc.activity.map((a) => a.kind)
    for (const k of ['sent', 'invited', 'viewed', 'signed', 'completed']) expect(kinds).toContain(k)

    const [verdict, after] = await Promise.all([
      client.action<{ verdict: string; signatures: Array<{ valid: boolean; coversWholeFile: boolean }> }>('verifyPdf', { document: id }),
      visitor.action<Guest>('signing', { token: first }),
    ])
    expect(verdict.verdict).toBe('valid')
    expect(verdict.signatures[0]).toMatchObject({ valid: true, coversWholeFile: true })

    // The guest's page now offers the signed copy and its certificate.
    expect(after.document.status).toBe('completed')
    const pdf = bytesOf(after.pdf!)
    const [sig] = await verifyBytes(pdf)
    expect(sig).toMatchObject({ valid: true, digestMatches: true, signatureMatches: true })
    expect(after.links).toEqual({ signed: expect.any(String), certificate: expect.any(String) })
  })

  it('[S2] in signing order a later guest cannot sign before the earlier ones', async () => {
    const { id, signers } = await draft([
      { name: 'Ada', address: email() },
      { name: 'Grace', address: email() },
    ])
    await send(id)
    const second = await tokenOf(id, signers[1]!.id)
    const g = await visitor.action<Guest>('signing', { token: second })
    expect(g.blocked).toBe('not_your_turn')
    await expect(visitor.action('sign', { token: second, values: valuesFor(g.fields), consent: true })).rejects.toMatchObject({ status: 409 })
  })

  it('[S3] in parallel every guest may sign at once, in any order', async () => {
    const { id, signers } = await draft(
      [
        { name: 'Ada', address: email() },
        { name: 'Grace', address: email() },
      ],
      { order: 'parallel' },
    )
    await send(id)
    const [opened, first, second] = await Promise.all([read(id), tokenOf(id, signers[0]!.id), tokenOf(id, signers[1]!.id)])
    expect(opened.signers.every((s) => s.current && s.mailState === 'sent')).toBe(true)
    for (const token of [second, first]) {
      const g = await visitor.action<Guest>('signing', { token })
      expect(g.blocked).toBeNull()
      await visitor.action('markViewed', { token })
      await visitor.action('sign', { token, values: valuesFor(g.fields), consent: true })
    }
    await settle()
    const doc = await read(id)
    expect(doc.document.status).toBe('completed')
  })

  it('[S4] signing needs consent and every required field, with values that fit', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }, { name: 'Grace', address: email() }], {
      order: 'parallel',
      extra: (s) => [
        { signer: s[0]!.id, type: 'dropdown', page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.04, required: true, options: 'Basic\nPremium' },
        { signer: s[0]!.id, type: 'email', page: 1, x: 0.1, y: 0.3, w: 0.2, h: 0.04, required: false },
      ],
    })
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    const g = await visitor.action<Guest>('signing', { token })
    const values = valuesFor(g.fields)
    const signatureField = g.fields.find((f) => f.type === 'signature')!.id
    const dropdown = g.fields.find((f) => f.type === 'dropdown')!.id
    const mail = g.fields.find((f) => f.type === 'email')!.id
    await expect(visitor.action('sign', { token, values, consent: false })).rejects.toMatchObject({ status: 422 })
    await expect(visitor.action('sign', { token, values: { ...values, [signatureField]: {} }, consent: true })).rejects.toMatchObject({ status: 422 })
    await expect(visitor.action('sign', { token, values: { ...values, [dropdown]: { text: 'Gold' } }, consent: true })).rejects.toMatchObject({ status: 422 })
    await expect(visitor.action('sign', { token, values: { ...values, [mail]: { text: 'not a mail' } }, consent: true })).rejects.toMatchObject({ status: 422 })
    const { [mail]: _optional, ...withoutOptional } = values
    await visitor.action('sign', { token, values: withoutOptional, consent: true })
    await settle()
    expect((await read(id)).signers.find((x) => x.id === signers[0]!.id)?.status).toBe('signed')
  })

  it('[S5] a guest who declines ends the document for everyone, with the reason', async () => {
    const { id, signers } = await draft(
      [
        { name: 'Ada', address: email() },
        { name: 'Grace', address: email() },
      ],
      { order: 'parallel' },
    )
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    const other = await tokenOf(id, signers[1]!.id)
    await visitor.action('decline', { token, reason: 'Wrong price' })
    await settle()
    const doc = await read(id)
    expect(doc.document.status).toBe('declined')
    expect(doc.document.reason).toBe('Wrong price')
    expect(doc.signers[0]!.status).toBe('declined')
    expect(doc.activity.map((a) => a.kind)).toContain('declined')
    expect((await visitor.action<Guest>('signing', { token: other })).blocked).toBe('not_open')
    await expect(visitor.action('decline', { token: other })).rejects.toMatchObject({ status: 409 })
  })

  it('[S6] a cancelled document can no longer be signed', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    const g = await visitor.action<Guest>('signing', { token })
    await client.action('cancelDocument', { document: id, reason: 'Sent by mistake' })
    await settle()
    const doc = await read(id)
    expect(doc.document.status).toBe('cancelled')
    expect(doc.activity.map((a) => a.kind)).toContain('cancelled')
    await expect(visitor.action('sign', { token, values: valuesFor(g.fields), consent: true })).rejects.toMatchObject({ status: 409 })
    await expect(client.action('cancelDocument', { document: id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S7] a document whose signing period ran out expires', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    await client.triggers.fire('expire', `expire:${id}`)
    await settle()
    const doc = await read(id)
    expect(doc.document.status).toBe('expired')
    expect(doc.activity.map((a) => a.kind)).toContain('expired')
    expect((await visitor.action<Guest>('signing', { token })).blocked).toBe('not_open')
  })

  it('[S8] reminders go to the signers whose turn it is, by hand and on schedule', async () => {
    const { id } = await draft([
      { name: 'Ada', address: email() },
      { name: 'Grace', address: email() },
    ])
    await send(id)
    const { reminded } = await client.action<{ reminded: number }>('remindSigners', { document: id })
    expect(reminded).toBe(1)
    await settle()
    let doc = await read(id)
    expect(doc.activity.filter((a) => a.kind === 'reminded')).toHaveLength(1)
    await client.triggers.fire('remind', `remind:${id}`)
    await settle()
    doc = await read(id)
    expect(doc.activity.filter((a) => a.kind === 'reminded')).toHaveLength(2)
  })

  it('[S9] a renewed link replaces the old one, which stops working', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }, { name: 'Grace', address: email() }], { order: 'parallel' })
    await send(id)
    const old = await tokenOf(id, signers[0]!.id)
    const fresh = email()
    const { link } = await client.action<{ link: string }>('renewLink', { document: id, signer: signers[0]!.id, address: fresh })
    await settle()
    await expect(visitor.action('signing', { token: old })).rejects.toMatchObject({ status: 404 })
    const token = link.split('/s/')[1]!
    await guestSigns(token)
    const doc = await read(id)
    expect(doc.signers.find((x) => x.id === signers[0]!.id)?.status).toBe('signed')
    expect(doc.activity.map((a) => a.kind)).toContain('link_renewed')
  })

  it('[S10] with the code check a guest signs only with the code sent to their address', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }], { verifyEmail: true })
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    const g = await visitor.action<Guest>('signing', { token })
    expect(g.document.verifyEmail).toBe(true)
    await expect(visitor.action('sign', { token, values: valuesFor(g.fields), consent: true })).rejects.toMatchObject({ status: 409 })
    const sent = await visitor.action<{ sent: boolean }>('sendCode', { token })
    expect(sent.sent).toBe(true)
    await expect(visitor.action('sendCode', { token })).rejects.toMatchObject({ status: 409 })
    await expect(visitor.action('sign', { token, values: valuesFor(g.fields), consent: true, code: '000000' })).rejects.toMatchObject({ status: 409 })
    await settle()
    expect((await read(id)).activity.map((a) => a.kind)).toContain('code_sent')
  })

  it('[S11] made-up and tampered links lead nowhere', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    const forged = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA')
    await expect(visitor.action('signing', { token: forged })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('signing', { token: 'nonsense' })).rejects.toMatchObject({ status: 404 })
    await expect(visitor.action('markViewed', { token: forged })).rejects.toMatchObject({ status: 404 })
  })

  it('links never end like a file name, which the app host would not serve the app for, and older dotted links still open', async () => {
    const { id, signers } = await draft([{ name: 'Ada', address: email() }])
    await send(id)
    const token = await tokenOf(id, signers[0]!.id)
    expect(token).not.toMatch(/\.[a-z0-9]+$/i)
    expect(token).toMatch(/^[0-9a-f-]{36}_[A-Za-z0-9_-]{32}$/)
    const dotted = `${token.slice(0, 36)}.${token.slice(37)}`
    expect((await visitor.action<Guest>('signing', { token: dotted })).signer.name).toBe('Ada')
  })
})
