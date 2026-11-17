import type { ShellContext } from '@openbase/app-sdk/ui'
import { VaultSession } from './crypto/session'
import type { VaultLabel } from './sealing'
let session: VaultSession | null = null
let generation = 0
let locking = false
let person: string | null = null
let labels: Record<string, VaultLabel> = {}
const listeners = new Set<() => void>()
export const sessionGeneration = () => generation
export const currentSession = () => session && !session.locked ? session : null
export const vaultLabels = () => labels
export function subscribeSession(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
export function lockSession(): void {
  if (locking) return
  locking = true
  const old = session
  session = null
  old?.lock()
  labels = {}
  locking = false
  generation++
  listeners.forEach((listener) => listener())
}
export function installSession(next: VaultSession): void {
  session?.lock()
  session = next
  labels = {}
  generation++
  listeners.forEach((listener) => listener())
}
export function rememberVaultName(id: string, label: VaultLabel): void {
  labels = { ...labels, [id]: label }
  listeners.forEach((listener) => listener())
}
export function shellChanged(context: ShellContext): void {
  const nextPerson = context.user?.id ?? null
  if (context.foreground !== true || context.secureInput !== true || (person !== null && person !== nextPerson)) lockSession()
  person = nextPerson
}
