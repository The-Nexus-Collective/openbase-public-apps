import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib'
import app from '../openbase.app'
import type { FieldValue, Placement } from '../shared/types'

export const client = createTestClient(app)
export const visitor = createTestClient(app, { as: 'visitor' })
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

export const SITE = 'https://sign.example.com'

export async function settle(): Promise<void> {
  const res = await client.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

/** Links point at a fixed address in tests; the app's own address is not known there. */
export async function siteSettings(): Promise<void> {
  const site = async () => (await client.collection('settings').list({ where: { scope: 'site' }, limit: 1 }))[0]
  let s = await site()
  if (!s) {
    try {
      s = await client.collection('settings').insert({ scope: 'site', siteUrl: SITE })
    } catch (err) {
      s = await site()
      if (!s) throw err
    }
  }
  if (s.siteUrl !== SITE) await client.collection('settings').update(s.id, { siteUrl: SITE })
  await settle()
}

export async function samplePdf(pages = 2, rotate = 0): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const page = pdf.addPage([595.28, 841.89])
    page.drawText(`Agreement page ${i + 1}`, { x: 60, y: 760, size: 18, font })
    if (rotate) page.setRotation(degrees(rotate))
  }
  return pdf.save()
}

let n = 0
export const email = () => `signer${++n}.${Date.now().toString(36)}@example.com`

type Persona = ReturnType<typeof as> | typeof client

export async function upload(by: Persona = client, bytes?: Uint8Array) {
  const data = bytes ?? (await samplePdf())
  const ref = await by.files.save(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), { folder: null, name: `Agreement ${++n}.pdf` })
  return ref.id
}

export type Signer = { id: string; position: number; name: string | null; address: string | null; person: string | null; role: string | null }

/** The test runtime takes files into the drive only, so documents start from there. */
export async function create(by: Persona = client, extra: Record<string, unknown> = {}): Promise<string> {
  const { id } = await by.action<{ id: string }>('createDocument', { drive: await upload(by), title: 'Service agreement', language: 'en', ...extra })
  return id
}

/** A draft with the given signers and one required signature field each. */
export async function draft(signers: Array<{ name?: string; address?: string; person?: string; role?: string }>, opts: { by?: Persona; order?: 'sequential' | 'parallel'; verifyEmail?: boolean; extra?: (s: Signer[]) => Placement[] } = {}) {
  const by = opts.by ?? client
  const id = await create(by)
  const set = await by.action<{ signers: Signer[] }>('setSigners', { document: id, signers })
  if (opts.order || opts.verifyEmail !== undefined) await by.action('updateDocument', { document: id, ...(opts.order ? { order: opts.order } : {}), ...(opts.verifyEmail !== undefined ? { verifyEmail: opts.verifyEmail } : {}) })
  const fields: Placement[] = set.signers.map((s, i) => ({ signer: s.id, type: 'signature', page: 2, x: 0.1, y: 0.7 + i * 0.09 > 0.9 ? 0.1 : 0.7 + i * 0.09, w: 0.3, h: 0.07, required: true }))
  await by.action('saveFields', { document: id, fields: [...fields, ...(opts.extra?.(set.signers) ?? [])] })
  return { id, signers: set.signers }
}

export async function send(id: string, by: Persona = client) {
  const sent = await by.action<{ status: string; signNow: string | null }>('sendDocument', { document: id })
  await settle()
  return sent
}

export async function tokenOf(document: string, signer: string, by: Persona = client): Promise<string> {
  const { link } = await by.action<{ link: string }>('signingLink', { document, signer })
  return link.slice(`${SITE}/s/`.length)
}

export type Guest = {
  document: { title: string; status: string; language: string; verifyEmail: boolean; sender: string | null }
  signer: { name: string | null; status: string; viewed: boolean }
  blocked: string | null
  signers: Array<{ name: string; status: string; me: boolean }>
  fields: Array<{ id: string; type: string; required: boolean; options: string[] }>
  pdf: string | null
  links: { signed: string | null; certificate: string | null } | null
}

export const signature: FieldValue = { drawing: { d: 'M10 60 C 40 10, 80 10, 110 60 S 180 110, 210 40', w: 220, h: 100 } }

/** Fills every field a guest has with something that fits. */
export function valuesFor(fields: Guest['fields']): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {}
  for (const f of fields) {
    if (f.type === 'signature' || f.type === 'initials') out[f.id] = signature
    else if (f.type === 'checkbox') out[f.id] = { checked: true }
    else if (f.type === 'dropdown') out[f.id] = { text: f.options[0]! }
    else if (f.type === 'email') out[f.id] = { text: 'ada@example.com' }
    else if (f.type === 'number') out[f.id] = { text: '42' }
    else out[f.id] = { text: 'Ada Lovelace' }
  }
  return out
}

export async function guestSigns(token: string): Promise<Guest> {
  const g = await visitor.action<Guest>('signing', { token })
  await visitor.action('markViewed', { token })
  await visitor.action('sign', { token, values: valuesFor(g.fields), consent: true })
  await settle()
  return g
}

export function bytesOf(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}
