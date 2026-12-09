import type { ShellContext } from '@openbase/app-sdk/ui'
import { VaultSession } from './crypto/session'
import type { VaultLabel } from './sealing'
import { forgetOpened } from './recent'
let session: VaultSession | null = null
let generation = 0
let locking = false
let person: string | null = null
let env: string | null = null
let labels: Record<string, VaultLabel> = {}
let trusted = new Map<string, string>()
export type LockReason = 'idle' | 'away'
let reason: LockReason | null = null
const listeners = new Set<() => void>()
export const sessionGeneration = () => generation
export const currentSession = () => session && !session.locked ? session : null
export const vaultLabels = () => labels
export const trustedKeys = () => trusted
export const lockReason = () => reason
export function subscribeSession(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
export function lockSession(why?: LockReason): void {
  if (locking) return
  locking = true
  const old = session
  if (old) reason = typeof why === 'string' ? why : null
  session = null
  old?.lock()
  forgetOpened()
  labels = {}
  trusted = new Map()
  locking = false
  generation++
  listeners.forEach((listener) => listener())
}
export function installSession(next: VaultSession, pins: ReadonlyMap<string, string> = new Map()): void {
  session?.lock()
  session = next
  reason = null
  labels = {}
  trusted = new Map(pins)
  generation++
  listeners.forEach((listener) => listener())
}
export function rememberVaultNames(found: Record<string, VaultLabel>): void {
  labels = { ...labels, ...found }
  listeners.forEach((listener) => listener())
}
export const rememberVaultName = (id: string, label: VaultLabel): void => rememberVaultNames({ [id]: label })
export function shellChanged(context: ShellContext): void {
  if (context.user === null && person === null && session === null) return
  const nextPerson = context.user?.id ?? null
  const switched = person !== null && (person !== nextPerson || env !== context.env)
  if (context.foreground !== true || context.secureInput !== true || switched) lockSession('away')
  if (switched) reason = null
  person = nextPerson
  env = context.env
}
