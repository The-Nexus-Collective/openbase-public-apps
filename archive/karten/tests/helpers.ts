import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import type { FileRef, ScriptedAiAnswer } from '@openbase/app-sdk'
import app from '../openbase.app'

export const client = createTestClient(app)
export const visitor = createTestClient(app, { as: 'visitor' })
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE
export const BASE = 'https://karten.test'

export type Client = ReturnType<typeof as>

export const briefAnswer = (concept: string, story: string): ScriptedAiAnswer => ({ match: `"story":${JSON.stringify(story)}`, json: { concept, composition: 'centred', personalDetails: [], mustAvoid: [] } })
export const messageAnswer = (text: string, cardIdea: string): ScriptedAiAnswer => ({ match: `"cardIdea":${JSON.stringify(cardIdea)}`, text })

export async function script(answers: ScriptedAiAnswer[]): Promise<void> {
  await client.ai.script(answers)
}

export async function settle(): Promise<void> {
  const res = await client.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

export function png(): Blob {
  const bytes = Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: 'image/png' })
}

export function upload(collection: 'artworks' | 'photos' | 'publications' | 'references', field: string, by: Client = client): Promise<FileRef> {
  return by.files.upload(png(), { collection, field, name: `${field}.png` })
}

export type CardState = {
  id: string
  title: string | null
  kind: string
  format: string
  style: string
  tone: string
  language: string | null
  recipient: string | null
  occasion: string | null
  campaign: string | null
  photos: number
  front: { kind: string; text: string | null }[]
  artwork: { id: string; version: number; status: string } | null
  versions: { id: string; version: number; source: string; status: string; instruction?: string; error?: string }[]
  working: boolean
  published: { publishedAt: string | null; expiresAt: string | null; password: boolean } | null
  recipients: { id: string; name: string | null; email: string | null; status: string; link: string }[]
  next: string[]
}

export function createCard(input: Record<string, unknown> = {}, by: Client = client): Promise<CardState> {
  return by.action<CardState>('createCard', { kind: 'illustration', format: 'a6_portrait', ...input })
}

export function describeCard(card: string, by: Client = client): Promise<CardState> {
  return by.action<CardState>('describeCard', { card })
}

/** An illustrated card with an idea and a finished first version. */
export async function illustrated(by: Client = client): Promise<CardState> {
  const description = `A fox reading a book under a lamp, cosy autumn evening, ${crypto.randomUUID()}`
  await script([briefAnswer('A fox reading under a lamp', description)])
  const card = await createCard({ description }, by)
  await by.action('generateArtwork', { card: card.id })
  await settle()
  return describeCard(card.id, by)
}

export type Published = { published: string; password: boolean; links: { id: string; name: string | null; path: string }[] }

export async function publishCard(card: string, extra: Record<string, unknown> = {}, by: Client = client): Promise<Published> {
  return by.action<Published>('publishCard', { card, front: await upload('publications', 'front', by), ...extra })
}

export const tokenOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export type SharedOpen = { locked: false; face: { format: string; message: string; signature?: string; page: { scene: string; seal: string; sender: string } }; front: string; logo: string | null; name: string | null }
export type SharedLocked = { locked: true; face: { page: unknown } }

export const day = (offsetDays: number, yearsAgo = 0): string => {
  const d = new Date(Date.now() + offsetDays * 86_400_000)
  d.setUTCFullYear(d.getUTCFullYear() - yearsAgo)
  return d.toISOString().slice(0, 10)
}

let seq = 0
/** An address no other test uses, since contacts are shared by the whole workspace. */
export const email = (name: string): string => `${name}.${Date.now().toString(36)}${(seq++).toString(36)}@example.com`

export const TEST_MAILBOX = 'app@test.openbase.invalid'

/** Lets the app note the shared mailbox the test environment gives it. */
export async function mailReady(): Promise<void> {
  await client.action('checkMailSenders', {})
  await client.triggers.fire('checkSenders', 'senders')
  await settle()
}
