// Shared by Leave, Time and Payroll data: this folder is identical in the three apps, checked by scripts/essentials/rules-core.mjs.
import { roomOf } from './values'
import type { Bound, BoundValue, Day, Room, Value, Values } from './types'

/** On what a setting rests: the company alone, or an agreement the law lets go further. */
export const SETTING_BASES = ['company', 'collective-agreement', 'works-agreement', 'work-regulations'] as const
export type SettingBasis = (typeof SETTING_BASES)[number]

export type RoomCheck =
  | { ok: true }
  | {
      ok: false
      /** `no-room`: the law fixes it; `below`/`above`: outside the bound; `not-one-of`; `window`: not a window inside the allowed one. */
      reason: 'no-room' | 'below' | 'above' | 'not-one-of' | 'window' | 'not-a-number'
      key: string
      /** The bound as a number where it has one, for the message. */
      limit?: number
      source?: string
    }

const num = (v: BoundValue, values: Values, on: Day): number => (typeof v === 'number' ? v : values.get<number>(v.ref, on))

const minutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return h * 60 + m
}

/** Minutes from `from` to `to` going forward, across midnight. */
const length = (from: number, to: number) => (to - from + 1440) % 1440 || 1440

function checkBound(bound: Bound, value: Value, values: Values, on: Day, key: string, source: string): RoomCheck {
  const fail = (reason: Exclude<RoomCheck, { ok: true }>['reason'], limit?: number): RoomCheck => ({ ok: false, reason, key, source, ...(limit === undefined ? {} : { limit }) })
  switch (bound.kind) {
    case 'fixed':
      return fail('no-room')
    case 'oneOf':
      return bound.values.some((v) => JSON.stringify(v) === JSON.stringify(value)) ? { ok: true } : fail('not-one-of')
    case 'window': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('window')
      const w = value as { from?: unknown; to?: unknown }
      if (typeof w.from !== 'string' || typeof w.to !== 'string' || !/^\d{2}:\d{2}$/.test(w.from) || !/^\d{2}:\d{2}$/.test(w.to)) return fail('window')
      const outer = { from: minutes(bound.within.from), to: minutes(bound.within.to) }
      const start = length(outer.from, minutes(w.from)) % 1440
      const span = length(minutes(w.from), minutes(w.to))
      const room = length(outer.from, outer.to)
      return span === bound.hours * 60 && start + span <= room ? { ok: true } : fail('window', bound.hours)
    }
    default: {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('not-a-number')
      if (bound.kind === 'atLeast') {
        const min = num(bound.value, values, on)
        return value >= min ? { ok: true } : fail('below', min)
      }
      if (bound.kind === 'atMost') {
        const max = num(bound.value, values, on)
        return value <= max ? { ok: true } : fail('above', max)
      }
      const min = num(bound.min, values, on)
      const max = num(bound.max, values, on)
      return value < min ? fail('below', min) : value > max ? fail('above', max) : { ok: true }
    }
  }
}

/**
 * Whether a company setting may hold `value` on `on`: inside the room's `company` bound, or, resting on an
 * agreement, inside its `agreement` bound. A key without a room is no legal value and is always allowed.
 */
export function checkSetting(input: { rooms: readonly Room[]; values: Values; key: string; value: Value; on: Day; basis: SettingBasis; legal?: boolean }): RoomCheck {
  const room = roomOf(input.rooms, input.key, input.on)
  if (!room) return input.legal ? { ok: false, reason: 'no-room', key: input.key } : { ok: true }
  const company = checkBound(room.company, input.value, input.values, input.on, input.key, room.source)
  if (company.ok || input.basis === 'company' || !room.agreement) return company
  return checkBound(room.agreement, input.value, input.values, input.on, input.key, room.source)
}

/**
 * A setting as it applies on `on`: inside the room valid that day. A law that later raised the floor above a
 * setting wins from its date, and `clamped` says so, so HR sees a finding.
 */
export function clampSetting(input: { rooms: readonly Room[]; values: Values; key: string; value: number; on: Day; basis: SettingBasis }): { value: number; clamped: boolean } {
  const room = roomOf(input.rooms, input.key, input.on)
  if (!room) return { value: input.value, clamped: false }
  const bound = input.basis !== 'company' && room.agreement ? room.agreement : room.company
  const clamp = (min: number | null, max: number | null) => {
    const v = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, input.value))
    return { value: v, clamped: v !== input.value }
  }
  switch (bound.kind) {
    case 'atLeast':
      return clamp(num(bound.value, input.values, input.on), null)
    case 'atMost':
      return clamp(null, num(bound.value, input.values, input.on))
    case 'between':
      return clamp(num(bound.min, input.values, input.on), num(bound.max, input.values, input.on))
    default:
      return { value: input.value, clamped: false }
  }
}
