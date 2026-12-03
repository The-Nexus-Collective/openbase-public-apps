import type { ContractDefinition } from '@openbase/app-sdk'

/**
 * `absence@1`, which Leave defines and holds (ADR 0007 §5, L12): that someone is away, never why. No type and
 * no reason travel, since a type can reveal health (GDPR Art. 9). `away` is `no` for an absence that is work
 * elsewhere (a business trip, training, a home-office day). Half days are named in `half`. A global name: Leave
 * is published in the App Store.
 */

const date = { type: 'string', format: 'date' } as const
const person = { type: 'string', format: 'uuid' } as const

export const HALF = ['none', 'start', 'end', 'both'] as const
export const AWAY = ['yes', 'no'] as const

export const absenceContract: ContractDefinition = {
  label: { en: 'absences', de: 'Abwesenheiten', nb: 'fravær', pl: 'nieobecności' },
  fields: {
    person: { type: 'person', required: true },
    employment: { type: 'ref', ref: 'employment@1' },
    startDate: { type: 'date', required: true },
    endDate: { type: 'date', required: true },
    half: { type: 'enum', values: [...HALF] },
    away: { type: 'enum', values: [...AWAY] },
  },
  actions: {
    absentOn: {
      description:
        'Whether a person is absent on a day: `absent` true for an approved absence that takes them away (a half day counts), with `share` the part of the day (1 or 0.5). Work elsewhere (a business trip, a home-office day) is not absent. No type, no reason. For approvers’ substitutes, shift planning and the like.',
      apps: true,
      input: { type: 'object', properties: { person, date }, required: ['person', 'date'] },
      output: {
        type: 'object',
        properties: { absent: { type: 'boolean' }, share: { type: 'number', minimum: 0, maximum: 1 } },
        required: ['absent'],
      },
    },
    days: {
      description:
        'The approved absences of one employment for each day from `from` to `to` (at most 366 days): for every day with one, the absent share of the day (`share`, 1 or 0.5), the planned hours it covers (`hours`) and whether it takes the person away (`away`). Days without an absence are left out. No type, no reason. For time tracking, which lowers the target by absent hours, and planning.',
      apps: true,
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' }, from: date, to: date }, required: ['employment', 'from', 'to'] },
      output: {
        type: 'object',
        properties: {
          days: {
            type: 'array',
            maxItems: 366,
            items: {
              type: 'object',
              properties: { date, share: { type: 'number', minimum: 0, maximum: 1 }, hours: { type: 'number', minimum: 0, maximum: 24 }, away: { type: 'boolean' } },
              required: ['date', 'share', 'away'],
            },
          },
        },
        required: ['days'],
      },
      rules: [{ rule: 'notBefore', field: 'to', other: 'from' }],
    },
  },
  states: { requested: {}, approved: {}, cancelled: { final: true } },
  events: {
    requested: { when: 'enters requested' },
    approved: { when: 'enters approved' },
    cancelled: { when: 'enters cancelled' },
    changed: {},
  },
}

export const CONTRACTS = { 'absence@1': absenceContract }
