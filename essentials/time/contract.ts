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

const num = { type: 'number' } as const

/** The month fields of `time-month@1`: hours of a closed month, empty while it is open (T15). */
export const MONTH_FIGURES = [
  'targetHours',
  'workedHours',
  'absentHours',
  'overtimeHours',
  'balanceHours',
  'paidOutHours',
  'payoutFactor',
  'timeOffHours',
  'overtime50Hours',
  'overtime100Hours',
  'nightHours',
  'nightHighHours',
  'sundayHours',
  'holidayHours',
  'holidayHighHours',
  'noDayOffHours',
  'normHours',
  'periodNormHours',
  'periodWorkedHours',
  'warnings',
] as const

/**
 * `time-month@1`, which Time defines and holds (T15, P3): one employment's
 * month for payroll, open while people still change it, closed on the legal
 * entity's close day (T3). The hours are the snapshot at the close; an open
 * month has none. HR-only: Time admins, Time payroll, HR for the legal
 * entity, and apps HR names in Time (Payroll data); no app reads it by
 * default. Hours only: money is payroll's (T13, T16). A global name: Time is
 * published in the App Store.
 *
 * - `targetHours` HR Core's target less absent hours; `workedHours` recorded;
 *   `absentHours` absences from Leave on planned days.
 * - `overtimeHours` the change the month brought; `balanceHours` the account
 *   at its end. Both empty for trust-based time or without an account.
 * - `paidOutHours` with `payoutFactor` (T13); `timeOffHours` time off in lieu.
 * - `overtime50Hours`, `overtime100Hours`: overtime by supplement (Poland,
 *   art. 151¹ KP, PL36).
 * - Premium windows (T16): `nightHours` (Germany 20–6, Poland the legal
 *   entity's window), `nightHighHours` (Germany 0–4, begun before),
 *   `sundayHours`, `holidayHours`, `holidayHighHours` (Germany 24 and 31
 *   December from 14:00, 25 and 26 December, 1 May): § 3b EStG.
 * - `noDayOffHours`: hours worked on a Sunday or holiday whose day off was
 *   not given within its span, which ended in the month (Poland, PL38).
 * - `normHours`: the month's working-time norm (Poland, art. 130 KP);
 *   `periodFrom`, `periodTo`, `periodNormHours`, `periodWorkedHours`: the
 *   settlement period, its norm and hours worked in it up to the month's end.
 * - `warnings`: what the country rules and the account found in the month.
 */
export const timeMonthContract: ContractDefinition = {
  label: { en: 'months of working time', de: 'Arbeitszeitmonate', nb: 'arbeidstidsmåneder', pl: 'miesiące czasu pracy' },
  fields: {
    person: { type: 'person', required: true },
    employment: { type: 'ref', ref: 'employment@1', required: true },
    legalEntity: { type: 'ref', ref: 'legal-entity@1' },
    month: { type: 'string', required: true },
    state: { type: 'enum', values: ['open', 'closed'], required: true },
    closedAt: { type: 'datetime' },
    targetHours: num,
    workedHours: num,
    absentHours: num,
    overtimeHours: num,
    balanceHours: num,
    paidOutHours: num,
    payoutFactor: num,
    timeOffHours: num,
    overtime50Hours: num,
    overtime100Hours: num,
    nightHours: num,
    nightHighHours: num,
    sundayHours: num,
    holidayHours: num,
    holidayHighHours: num,
    noDayOffHours: num,
    normHours: num,
    periodFrom: { type: 'date' },
    periodTo: { type: 'date' },
    periodNormHours: num,
    periodWorkedHours: num,
    warnings: num,
  },
  actions: {
    closedThrough: {
      description:
        'For a legal entity: `month` (YYYY-MM), the last month whose close day in Time has passed, so its months closed by themselves (T3); `closed` and `open` count the employments of that month by state (open: reopened by HR, or not closed yet this morning); `nextClosesOn` the day the month after it closes. For a payroll app that closes month M with Time’s last closed month (M−1 by default) and lists the months still open.',
      apps: true,
      input: { type: 'object', properties: { legalEntity: { type: 'string', ref: 'legal-entity@1' } }, required: ['legalEntity'] },
      output: {
        type: 'object',
        properties: { month: { type: 'string' }, closed: { type: 'number', integer: true, minimum: 0 }, open: { type: 'number', integer: true, minimum: 0 }, nextClosesOn: date },
        required: ['month', 'closed', 'open', 'nextClosesOn'],
      },
    },
  },
  states: { open: {}, closed: {} },
  events: { closed: { when: 'enters closed' }, reopened: { when: 'enters open' } },
}

export const CONTRACTS = { 'overtime-account@1': overtimeAccountContract, 'time-month@1': timeMonthContract }
