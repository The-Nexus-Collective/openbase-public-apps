import { z } from 'zod'
import { draftRecord, type DraftRecord } from './new-draft'
import { CLIPBOARD_CHOICES, DEFAULT_SETTINGS, IDLE_CHOICES, type Settings } from './config'

export type Area = {
  get(key: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(key: string): Promise<void>
}

const ciphertext = z.object({ format: z.literal('xchacha20poly1305-v1'), nonce: z.string(), data: z.string() })
export const profileSchema = z.object({
  format: z.literal('vault-profile-argon2id-3-64m-v1'),
  personId: z.string().min(1).max(200),
  publicKey: z.string().min(1).max(100),
  salt: z.string().min(1).max(100),
  encryptedPrivateKey: ciphertext,
})

const trustSchema = z.object({
  profile: profileSchema.nullable(),
  pins: z.record(z.string(), z.string()),
  versions: z.record(z.string(), z.number().int().min(1)),
})
export type Trust = z.infer<typeof trustSchema>
export const EMPTY_TRUST: Trust = { profile: null, pins: {}, versions: {} }

const tokensSchema = z.object({ access: z.string(), refresh: z.string(), expiresAt: z.number() })
export type Tokens = z.infer<typeof tokensSchema>

const workspaceSchema = z.object({
  slug: z.string(),
  name: z.string(),
  appSlug: z.string(),
  locale: z.string().nullable(),
  tokens: tokensSchema.nullable(),
  trust: trustSchema,
})
export type Workspace = z.infer<typeof workspaceSchema>

export const oneOf = <T extends number>(choices: readonly T[]) => z.custom<T>((n) => typeof n === 'number' && (choices as readonly number[]).includes(n))
const settingsSchema = z.object({ idleMinutes: oneOf(IDLE_CHOICES), clipboardSeconds: oneOf(CLIPBOARD_CHOICES) })

const unlockedSchema = z.object({ personId: z.string(), publicKey: z.string(), secret: z.string() })
export type Unlocked = z.infer<typeof unlockedSchema>

const appSessionSchema = z.object({ token: z.string(), expiresAt: z.number(), frameUrl: z.string() })
export type AppSession = z.infer<typeof appSessionSchema>

const passkeyReceiptSchema = z.object({ workspace: z.string(), vaultName: z.string(), expiresAt: z.number() })
export type PasskeyReceipt = z.infer<typeof passkeyReceiptSchema>

export const lockReasons = ['idle', 'screen', 'manual', 'app'] as const
export type LockReason = (typeof lockReasons)[number]

const without = <T>(record: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

async function read<T>(area: Area, key: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  const parsed = schema.safeParse((await area.get(key))[key])
  return parsed.success ? parsed.data : fallback
}

export class Store {
  // The background worker owns these read-modify-write records. Queue
  // mutations so a write cannot replace a newer snapshot from another action.
  #writes: Promise<unknown> = Promise.resolve()

  constructor(readonly local: Area, readonly session: Area) {}

  #write<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#writes.then(operation)
    this.#writes = next.catch(() => undefined)
    return next
  }

  workspaces(): Promise<Record<string, Workspace>> {
    return read(this.local, 'workspaces', z.record(z.string(), workspaceSchema), {})
  }
  async workspace(slug: string): Promise<Workspace | null> {
    return (await this.workspaces())[slug] ?? null
  }
  saveWorkspace(workspace: Workspace): Promise<void> {
    return this.#write(async () => this.local.set({ workspaces: { ...(await this.workspaces()), [workspace.slug]: workspace } }))
  }
  updateWorkspace(slug: string, change: (w: Workspace) => Workspace): Promise<Workspace | null> {
    return this.#write(async () => {
      const all = await this.workspaces()
      const current = all[slug]
      if (!current) return null
      const next = change(current)
      await this.local.set({ workspaces: { ...all, [slug]: next } })
      return next
    })
  }
  removeWorkspace(slug: string): Promise<void> {
    return this.#write(async () => {
      await this.local.set({ workspaces: without(await this.workspaces(), slug) })
      await this.#clearWorkspaceSession(slug)
    })
  }
  clearWorkspaceSession(slug: string): Promise<void> {
    return this.#write(() => this.#clearWorkspaceSession(slug))
  }
  async #clearWorkspaceSession(slug: string): Promise<void> {
    await this.session.set({ unlocked: without(await this.unlocked(), slug), appSessions: without(await this.appSessions(), slug), popupDraft: null, passkeyReceipt: null })
  }

  async settings(): Promise<Settings> {
    return { ...DEFAULT_SETTINGS, ...(await read(this.local, 'settings', settingsSchema.partial(), {})) } 
  }
  saveSettings(change: Partial<Settings>): Promise<Settings> {
    return this.#write(async () => {
      const next = { ...(await this.settings()), ...change }
      await this.local.set({ settings: settingsSchema.parse(next) })
      return next
    })
  }

  suppressedSaveOrigins(): Promise<string[]> {
    return read(this.local, 'suppressedSaveOrigins', z.array(z.string().max(512)), [])
  }

  setSavePromptSuppressed(origin: string, suppressed: boolean): Promise<void> {
    const url = new URL(origin)
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || origin.length > 512) throw new Error('not_found')
    return this.#write(async () => {
      const current = new Set(await this.suppressedSaveOrigins())
      if (suppressed) current.add(origin)
      else current.delete(origin)
      await this.local.set({ suppressedSaveOrigins: [...current].sort() })
    })
  }

  unlocked(): Promise<Record<string, Unlocked>> {
    return read(this.session, 'unlocked', z.record(z.string(), unlockedSchema), {})
  }
  saveUnlocked(slug: string, value: Unlocked): Promise<void> {
    return this.#write(async () => this.session.set({ unlocked: { ...(await this.unlocked()), [slug]: value } }))
  }
  clearUnlocked(): Promise<void> {
    return this.#write(() => this.session.set({ unlocked: {}, deadline: null, popupDraft: null, passkeyReceipt: null }))
  }

  passkeyReceipt(): Promise<PasskeyReceipt | null> {
    return read(this.session, 'passkeyReceipt', passkeyReceiptSchema.nullable(), null)
  }
  savePasskeyReceipt(receipt: PasskeyReceipt): Promise<void> {
    return this.#write(() => this.session.set({ passkeyReceipt: receipt }))
  }

  popupDraft(): Promise<DraftRecord | null> {
    return read(this.session, 'popupDraft', draftRecord.nullable(), null)
  }
  savePopupDraft(draft: DraftRecord | null): Promise<void> {
    return this.#write(() => this.session.set({ popupDraft: draft }))
  }

  deadline(): Promise<number | null> {
    return read(this.session, 'deadline', z.number().nullable(), null)
  }
  saveDeadline(deadline: number | null): Promise<void> {
    return this.#write(() => this.session.set({ deadline }))
  }
  async automaticPairingPaused(): Promise<boolean> {
    return (await this.session.get('automaticPairingPaused')).automaticPairingPaused === true
  }

  pauseAutomaticPairing(paused: boolean): Promise<void> {
    return this.#write(() => paused ? this.session.set({ automaticPairingPaused: true }) : this.session.remove('automaticPairingPaused'))
  }

  lockReason(): Promise<LockReason | null> {
    return read(this.session, 'lockReason', z.enum(lockReasons).nullable(), null)
  }
  saveLockReason(reason: LockReason | null): Promise<void> {
    return this.#write(() => this.session.set({ lockReason: reason }))
  }

  appSessions(): Promise<Record<string, AppSession>> {
    return read(this.session, 'appSessions', z.record(z.string(), appSessionSchema), {})
  }
  saveAppSession(slug: string, value: AppSession | null): Promise<void> {
    return this.#write(async () => {
      const rest = without(await this.appSessions(), slug)
      await this.session.set({ appSessions: value ? { ...rest, [slug]: value } : rest })
    })
  }
}
