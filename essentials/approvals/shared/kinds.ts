import { MAX_ATTRIBUTES, parseTexts, type Attributes, type Parsed } from './rules'
import { textIn, type Texts } from './text'

/**
 * What a calling app asks about, by name (OPEN-267 #23): the kinds of its requests and the attributes it sends with
 * them, each named per language tag by the app (`approval@1` `describe`). Approval admins choose them in a policy by
 * name instead of typing the app's words. Approvals also learns a kind and its attribute keys from each request, so
 * a kind the app never named still shows, by its word.
 */

export const ATTRIBUTE_TYPES = ['number', 'word'] as const
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number]
export type NamedValue = { value: string; names: Texts }
export type KindAttribute = { key: string; names: Texts; type: AttributeType; values: NamedValue[] }
export type KindEntry = { kind: string; names: Texts; attributes: KindAttribute[] }

export const MAX_KINDS = 100
export const MAX_VALUES = 50
/** The kind of a policy for every kind of an app. */
export const EVERY_KIND = '*'

const KIND = /^[a-z][a-z0-9-]{0,59}$/
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function names(raw: unknown, at: string, issues: string[]): Texts {
  const parsed = parseTexts(raw, at, 80)
  if (!parsed.ok) issues.push(...parsed.issues)
  else if (!parsed.value) issues.push(`${at}: the name in at least one language`)
  return parsed.ok && parsed.value ? parsed.value : {}
}

export const MAX_DECLARED_ATTRIBUTES = 50
export const MAX_NAMED_VALUES = 200

/**
 * What a calling app names in `describe`, flat so the contract stays shallow: its `kinds` with their names, the
 * `attributes` it sends with names and type (each for the kinds it lists, else for all of them), and the `values` of
 * word attributes with their names. Answers each kind with exactly the attributes that apply to it.
 */
export function parseKinds(raw: unknown): Parsed<KindEntry[]> {
  const input = isRecord(raw) ? raw : {}
  const rawKinds = input.kinds
  const rawAttributes = input.attributes ?? []
  const rawValues = input.values ?? []
  if (!Array.isArray(rawKinds) || rawKinds.length > MAX_KINDS) return { ok: false, issues: [`kinds: a list of at most ${MAX_KINDS} kinds`] }
  const issues: string[] = []
  if (!Array.isArray(rawAttributes) || rawAttributes.length > MAX_DECLARED_ATTRIBUTES) issues.push(`attributes: at most ${MAX_DECLARED_ATTRIBUTES} attributes`)
  if (!Array.isArray(rawValues) || rawValues.length > MAX_NAMED_VALUES) issues.push(`values: at most ${MAX_NAMED_VALUES} values`)
  if (issues.length) return { ok: false, issues }
  const kinds: { kind: string; names: Texts }[] = []
  ;(rawKinds as unknown[]).forEach((k, i) => {
    if (!isRecord(k) || typeof k.kind !== 'string' || !KIND.test(k.kind)) return void issues.push(`kinds[${i}].kind: the kind as the app asks it, lower-case letters, digits and dashes`)
    if (kinds.some((x) => x.kind === k.kind)) issues.push(`kinds[${i}].kind: ${k.kind} is named twice`)
    kinds.push({ kind: k.kind, names: names(k.names, `kinds[${i}].names`, issues) })
  })
  const values = new Map<string, NamedValue[]>()
  ;(rawValues as unknown[]).forEach((v, i) => {
    if (!isRecord(v) || typeof v.attribute !== 'string' || typeof v.value !== 'string' || !v.value || v.value.length > 200) return void issues.push(`values[${i}]: the attribute’s key and the word as the app sends it`)
    values.set(v.attribute, [...(values.get(v.attribute) ?? []), { value: v.value, names: names(v.names, `values[${i}].names`, issues) }].slice(0, MAX_VALUES))
  })
  const attributes: (KindAttribute & { kinds: string[] | null })[] = []
  ;(rawAttributes as unknown[]).forEach((a, i) => {
    if (!isRecord(a) || typeof a.key !== 'string' || !a.key.trim() || a.key.length > 40) return void issues.push(`attributes[${i}].key: the attribute as the app sends it, up to 40 characters`)
    const type = a.type === undefined ? 'number' : a.type
    if (!(ATTRIBUTE_TYPES as readonly unknown[]).includes(type)) issues.push(`attributes[${i}].type: number or word`)
    const of = a.kinds === undefined || a.kinds === null ? null : Array.isArray(a.kinds) && a.kinds.every((k) => typeof k === 'string') ? (a.kinds as string[]) : undefined
    if (of === undefined) issues.push(`attributes[${i}].kinds: the kinds it is sent with`)
    const own = values.get(a.key) ?? []
    if (own.length && type !== 'word') issues.push(`attributes[${i}]: only a word attribute names its values`)
    attributes.push({ key: a.key.trim(), names: names(a.names, `attributes[${i}].names`, issues), type: type as AttributeType, values: own, kinds: of ?? null })
  })
  for (const key of values.keys()) if (!attributes.some((a) => a.key === key)) issues.push(`values: ${key} is not an attribute named here`)
  if (issues.length) return { ok: false, issues }
  return {
    ok: true,
    value: kinds.map((k) => ({
      ...k,
      attributes: attributes.filter((a) => !a.kinds || a.kinds.includes(k.kind)).slice(0, MAX_ATTRIBUTES).map(({ kinds: _k, ...a }) => a),
    })),
  }
}

/** Attributes kept on a kind, read back leniently. */
export function readAttributes(raw: unknown): KindAttribute[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((a): a is KindAttribute => isRecord(a) && typeof a.key === 'string').map((a) => ({
    key: a.key,
    names: isRecord(a.names) ? (a.names as Texts) : {},
    type: a.type === 'word' ? 'word' : 'number',
    values: Array.isArray(a.values) ? (a.values as NamedValue[]).filter((v) => isRecord(v) && typeof v.value === 'string') : [],
  }))
}

/**
 * The attributes a kind has after a request carried `attributes`: those the app named keep their names; a key it
 * never named is added with its type from the value, so it can be chosen, by its word, until the app names it.
 */
export function learnAttributes(have: KindAttribute[], sent: Attributes): KindAttribute[] {
  const known = new Set(have.map((a) => a.key))
  const added = Object.entries(sent)
    .filter(([k]) => !known.has(k))
    .map(([key, v]): KindAttribute => ({ key, names: {}, type: typeof v === 'number' ? 'number' : 'word', values: [] }))
  return added.length ? [...have, ...added].slice(0, MAX_ATTRIBUTES) : have
}

/** A kind, an attribute or a value in the reader's language: the app's name for it, else its word. */
export const nameIn = (named: { names: Texts }, word: string, language: string): string => textIn(named.names, language, word)
