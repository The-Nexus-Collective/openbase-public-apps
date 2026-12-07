import type { ContractDefinition, ContractValueSchema } from '@openbase/app-sdk'
import { SETTING_BASES } from './rules/core'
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

/** Where a value comes from: the law, Time's default (nothing set), or the legal entity's setting and the agreement it rests on. */
export const VALUE_BASES = ['law', 'default', ...SETTING_BASES] as const
const origin: Record<string, ContractValueSchema> = {
  basis: { type: 'string', enum: [...VALUE_BASES] },
  validFrom: { ...date, description: 'The day the legal entity’s setting applies from; empty for the law and the default.' },
  reference: { type: 'string', description: 'Name and date of the agreement the setting rests on.' },
  source: { type: 'string', description: 'The provision of the law, for the law and the default.' },
}
const clock = { type: 'string', minLength: 5, maxLength: 5 } as const

/**
 * `time-settings@1`, which Time defines and holds on its settings: the dated
 * working-time values of a legal entity that other papers state, so they
 * exist once. A record is a settings row (the legal entity and the day it
 * applies from); the values come through `settings`. HR-only: Time admins,
 * Time setup, Time payroll, HR for the legal entity, and the apps HR names in
 * Time (HR Core's statement of terms, Onboarding); no app calls it by default.
 * A global name: Time is published in the App Store.
 */
export const timeSettingsContract: ContractDefinition = {
  label: { en: 'working-time settings', de: 'Arbeitszeiteinstellungen', nb: 'arbeidstidsinnstillinger', pl: 'ustawienia czasu pracy' },
  fields: {
    legalEntity: { type: 'ref', ref: 'legal-entity@1', required: true },
    validFrom: { type: 'date', required: true },
  },
  actions: {
    settings: {
      description:
        'The working-time values a legal entity has on a day (today when `on` is empty), as Time counts with them. `country` the rules that apply. `nightWindow` the night time: in Poland the legal entity’s 8 hours inside 21:00–07:00 (art. 151⁷ § 1 KP), in Germany 23:00–06:00 (§ 2 (3) ArbZG). `period` the settlement period that day (Poland, art. 129 KP): `months`, its first month of the year `startMonth`, and the span `from`–`to` holding `on`; none in Germany. `averagingWeeks` the span the daily hours average over (Germany, § 3 ArbZG). Each says its `basis`: the law, Time’s `default` while the legal entity set none, or the setting and the agreement it rests on (`validFrom`, `reference`). Neither is there for a country without rules. For papers that state them, e.g. the Polish statement of terms (art. 29 § 3 KP) or onboarding.',
      apps: true,
      input: { type: 'object', properties: { legalEntity: { type: 'string', ref: 'legal-entity@1' }, on: date }, required: ['legalEntity'] },
      output: {
        type: 'object',
        properties: {
          on: date,
          country: { type: ['string', 'null'] },
          nightWindow: { type: 'object', properties: { from: clock, to: clock, ...origin }, required: ['from', 'to', 'basis'] },
          period: {
            type: 'object',
            properties: { months: { type: 'number', integer: true, minimum: 1, maximum: 12 }, startMonth: { type: 'number', integer: true, minimum: 1, maximum: 12 }, from: date, to: date, ...origin },
            required: ['months', 'startMonth', 'from', 'to', 'basis'],
          },
          averagingWeeks: { type: 'number', integer: true, minimum: 1 },
        },
        required: ['on', 'country'],
      },
    },
  },
}

export const CONTRACTS = { 'overtime-account@1': overtimeAccountContract, 'time-month@1': timeMonthContract, 'time-settings@1': timeSettingsContract }
