import type { ContractDefinition } from '@openbase/app-sdk'
import { ACCOUNT_KINDS } from './shared/states'

/**
 * `overtime-account@1`, which Time defines and holds (T13, L27): the hours a
 * person has on their overtime account, and time off in lieu drawn from it.
 * Time owns the balance; Leave's hour-based type draws on it as the app and
 * is refused when it would overdraw. Each record is one booking. A global
 * name: Time is published in the App Store.
 */

const date = { type: 'string', format: 'date' } as const
const employment = { type: 'string', ref: 'employment@1' } as const

export const overtimeAccountContract: ContractDefinition = {
  label: { en: 'overtime accounts', de: 'Überstundenkonten', nb: 'overtidskontoer', pl: 'konta nadgodzin' },
  fields: {
    person: { type: 'person', required: true },
    employment: { type: 'ref', ref: 'employment@1', required: true },
    hours: { type: 'number', required: true },
    kind: { type: 'enum', values: [...ACCOUNT_KINDS], required: true },
    date: { type: 'date', required: true },
    note: { type: 'text' },
  },
  actions: {
    balance: {
      description:
        'The hours on the overtime account of one employment on a day (today when `on` is empty): closed periods, open overtime of the country rules, adjustments, payouts and time off already drawn; `floor` is the lowest the account may go (0 unless the legal entity allows a deficit). With `hours` (and `by`, as for draw) it also answers `cost`: what drawing those hours off on that day would take from the account, after the time-off factor. For a leave app that checks an hour-based request before it is approved: it fits while hours minus cost stays at or above floor.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date, hours: { type: 'number', minimum: 0.01, maximum: 2000 }, by: { type: 'string', enum: ['person', 'employer'] } }, required: ['employment'] },
      output: { type: 'object', properties: { hours: { type: 'number' }, floor: { type: 'number' }, cost: { type: 'number' } }, required: ['hours', 'floor'] },
    },
    draw: {
      description:
        'Books time off in lieu: `hours` off on `date` for the absence `source` (the calling app’s ref), set `by` the person (default) or the employer. The account gives up the hours divided by the time-off factor: the country’s where the law sets one (Poland 1 or 1.5), else the legal entity’s. Refused with conflict when the account would go below its floor. Drawing again for the same source answers the first booking. Answers the booking and the balance after it.',
      apps: true,
      input: {
        type: 'object',
        properties: { employment, hours: { type: 'number', minimum: 0.01, maximum: 2000 }, date, source: { type: 'string', minLength: 1, maxLength: 300 }, by: { type: 'string', enum: ['person', 'employer'] } },
        required: ['employment', 'hours', 'date', 'source'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'overtime-account@1' }, balance: { type: 'number' } }, required: ['id', 'balance'] },
    },
    release: {
      description: 'Gives back the time off drawn for an absence `source`, e.g. when the absence is cancelled: the booking is reversed, never deleted. Answers whether anything was released.',
      apps: true,
      input: { type: 'object', properties: { source: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['source'] },
      output: { type: 'object', properties: { released: { type: 'boolean' } }, required: ['released'] },
    },
  },
}

export const CONTRACTS = { 'overtime-account@1': overtimeAccountContract }
