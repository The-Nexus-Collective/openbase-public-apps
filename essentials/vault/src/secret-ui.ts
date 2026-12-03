import type { Contents, Field, ItemSection } from './item'

export const HIDDEN_SECRET = '••••••••'
const PRIVATE_FIELDS = new Set(['password', 'otp', 'securityanswer', 'pin', 'cvv', 'cardnumber', 'passkey'])

export const isPrivateField = (field: Field): boolean =>
  field.concealed || field.id === 'private_key' || PRIVATE_FIELDS.has(field.kind?.toLowerCase() ?? '')

export type Reveal = { scope: object; keys: ReadonlySet<string> }
export const isRevealed = (current: Reveal | null, scope: object, key: string): boolean =>
  current?.scope === scope && current.keys.has(key)

export function toggledReveal(current: Reveal | null, scope: object, key: string): Reveal {
  const keys = new Set(current?.scope === scope ? current.keys : [])
  if (!keys.delete(key)) keys.add(key)
  return { scope, keys }
}

export type FieldTarget = { section: number; index: number; field: Field }
export const fieldStillPresent = (sections: ItemSection[], target: FieldTarget): boolean =>
  sections[target.section]?.fields[target.index] === target.field

export function historyFactors({ totp, passkey }: Pick<Contents, 'totp' | 'passkey'>) {
  return {
    oneTimePassword: !!totp,
    passkey: passkey ? { site: passkey.rpId, account: passkey.userDisplayName || passkey.userName } : null,
  }
}
