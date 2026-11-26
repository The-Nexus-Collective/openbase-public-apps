import type { Ciphertext, Identity } from './crypto/vault'
import { decode } from './sealing'

export const MAX_OPENED = 100
export const SAVE_DELAY = 2000
const PURPOSE = 'recently-opened'

type Send = (sealed: string) => Promise<unknown>
let opened: string[] = []
let keeps = false
let pending: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let send: Send = () => Promise.resolve()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())

export function rememberOpened(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((other) => other !== id)].slice(0, MAX_OPENED)
}

export function sealOpened(identity: Identity, list: readonly string[]): string {
  const plain = new TextEncoder().encode(JSON.stringify(list.slice(0, MAX_OPENED)))
  try { return JSON.stringify(identity.sealOwn(plain, PURPOSE)) } finally { plain.fill(0) }
}

export function readOpened(identity: Identity, sealed: string | null | undefined): string[] {
  if (!sealed) return []
  const value = decode<unknown>(identity.openOwn(JSON.parse(sealed) as Ciphertext, PURPOSE))
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(0, MAX_OPENED) : []
}

export const openedItems = (): readonly string[] => opened
export function subscribeOpened(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }

export function startOpened(list: string[] | null, saver: Send): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  pending = null
  opened = list ?? []
  keeps = list !== null
  send = saver
  changed()
}

export function noteOpened(identity: Identity, id: string): void {
  if (opened[0] === id) return
  opened = rememberOpened(opened, id)
  changed()
  if (!keeps) return
  pending = sealOpened(identity, opened)
  if (timer === undefined) timer = setTimeout(flushOpened, SAVE_DELAY)
}

export function flushOpened(): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  const sealed = pending
  pending = null
  if (sealed) void send(sealed).catch(() => {})
}

export function forgetOpened(): void {
  flushOpened()
  opened = []
  keeps = false
  changed()
}
