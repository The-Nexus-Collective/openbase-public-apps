import type { ContractDefinition, ContractValueSchema } from '@openbase/app-sdk'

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

/**
 * `absence-payroll@1`, which Leave defines and holds (L19, P3): what payroll needs of the absences, HR-only. Each
 * record is one hand-over HR made: an app that may read the absences of a legal entity (or of every one) for
 * payroll, and whether the sick details go with them. People with Leave's HR right read through the actions
 * without one. The absences come through `month` (one legal entity, one month) and the figures at exit through
 * `exit`, so a month close reads exactly its month and nothing is copied. `absence@1` stays free of reasons.
 */

const month = { type: 'string', minLength: 7, maxLength: 7, description: 'YYYY-MM.' } as const
const employmentRef = { type: 'string', ref: 'employment@1' } as const
const counter: ContractValueSchema = {
  type: 'object',
  properties: {
    rule: { type: 'string', maxLength: 120 },
    used: { type: 'number', minimum: 0 },
    limit: { type: 'number', minimum: 0 },
    unit: { type: 'string', enum: ['days', 'weeks'] },
    per: { type: 'string', enum: ['illness', 'calendar-year'] },
    endsOn: { type: ['string', 'null'], format: 'date', description: 'The first day of this period past the limit; null while within it.' },
  },
  required: ['rule', 'used', 'limit', 'unit', 'per'],
}

export const SICK_DETAILS = ['yes', 'no'] as const

export const absencePayrollContract: ContractDefinition = {
  label: { en: 'absences for payroll', de: 'Abwesenheiten für die Lohnabrechnung', nb: 'fravær for lønn', pl: 'nieobecności do płac' },
  fields: {
    legalEntity: { type: 'ref', ref: 'legal-entity@1' },
    sickDetails: { type: 'enum', values: [...SICK_DETAILS] },
  },
  actions: {
    month: {
      description:
        'The approved absences of one legal entity in one month, for payroll (L19): one item per absence, cut at the month’s borders, with the person, the employment and its personnel number, the whole period with half days, the type key and payroll category, and in the month the first and last day, the calendar days, the absent working days (`days`, a half day 0.5), the planned hours they cover (`hours`), what it takes from the account (`amount`, in `unit`) and each day. At most 500 a page, in the order of the personnel number; `next` reads on. For a reader who gets the sick details, a sick period also carries them: the absence of the same illness it follows (`followsIllness`), the certificate’s kind and state, and the country’s `counters` on its last day in the month (continued pay per illness in Germany, employer-paid days per year in Poland) each with the first day of the period past its limit (`endsOn`). Without them, every kind of sickness reads as `sick`. People with Leave’s HR right, and apps HR named for the legal entity.',
      apps: true,
      input: { type: 'object', properties: { legalEntity: { type: 'string', ref: 'legal-entity@1' }, month, cursor: { type: 'string', maxLength: 20, description: 'The `next` of the page before.' } }, required: ['legalEntity', 'month'] },
      output: {
        type: 'object',
        properties: {
          sickDetails: { type: 'boolean' },
          next: { type: ['string', 'null'], maxLength: 20, description: 'Pass it as `cursor` for the next page; null on the last.' },
          absences: {
            type: 'array',
            maxItems: 500,
            items: {
              type: 'object',
              properties: {
                absence: { type: 'string', maxLength: 60, description: 'Leave’s id of the absence; stays the same across months.' },
                person: { type: 'string', format: 'uuid' },
                employment: employmentRef,
                personnelNumber: { type: 'string', maxLength: 60 },
                startDate: date,
                endDate: date,
                half: { type: 'string', enum: [...HALF] },
                type: { type: 'string', maxLength: 60 },
                category: { type: 'string', maxLength: 30 },
                unit: { type: 'string', enum: ['days', 'hours'] },
                from: date,
                to: date,
                calendarDays: { type: 'number', minimum: 0, maximum: 31 },
                days: { type: 'number', minimum: 0, maximum: 31 },
                hours: { type: 'number', minimum: 0, maximum: 744 },
                amount: { type: 'number' },
                dayList: {
                  type: 'array',
                  maxItems: 31,
                  items: { type: 'object', properties: { date, share: { type: 'number', minimum: 0, maximum: 1 }, hours: { type: 'number', minimum: 0, maximum: 24 }, amount: { type: 'number' } }, required: ['date', 'share', 'hours'] },
                },
                followsIllness: { type: ['string', 'null'], maxLength: 60, description: 'Sick details: the absence of the same illness this one follows.' },
                certificate: { type: 'string', enum: ['expected', 'received', 'none'], description: 'Sick details: the certificate’s state.' },
                certificateKind: { type: ['string', 'null'], maxLength: 20, description: 'Sick details: eau, e-zla or paper, by the country rules.' },
                receivedOn: { type: ['string', 'null'], format: 'date', description: 'Sick details: when HR marked the certificate received.' },
                counters: { type: 'array', maxItems: 10, items: counter, description: 'Sick details: the country’s counters on the last day in the month.' },
              },
              required: ['absence', 'person', 'employment', 'startDate', 'endDate', 'type', 'category', 'unit', 'from', 'to', 'calendarDays', 'days', 'hours', 'amount'],
            },
          },
        },
        required: ['sickDetails', 'absences', 'next'],
      },
    },
    balance: {
      description:
        'The leave account of one employment as it stood at the end of the day `on` (for payroll, the month’s last day): per leave year and part (statutory, contractual, company) what was granted, taken, expired and left by then and when it expires, and what was available on that day, in `unit`. Absences count with their days up to `on`, HR’s adjustments dated up to it, and parts that expired by then are expired; later years are left out. People with Leave’s HR right, and apps HR named for the employment’s legal entity.',
      apps: true,
      optional: true,
      input: { type: 'object', properties: { employment: employmentRef, on: date }, required: ['employment', 'on'] },
      output: {
        type: 'object',
        properties: {
          unit: { type: 'string', enum: ['days', 'hours'] },
          available: { type: 'number' },
          lines: {
            type: 'array',
            maxItems: 60,
            items: {
              type: 'object',
              properties: {
                year: { type: 'number', integer: true },
                part: { type: 'string', enum: ['statutory', 'contractual', 'company'] },
                granted: { type: 'number' },
                taken: { type: 'number' },
                expired: { type: 'number' },
                left: { type: 'number' },
                expiresOn: { type: ['string', 'null'], format: 'date' },
              },
              required: ['year', 'part', 'granted', 'taken', 'left', 'expiresOn'],
            },
          },
        },
        required: ['unit', 'available', 'lines'],
      },
    },
    previousEmployer: {
      description:
        'Records what the previous employer’s leave or work certificate says for the calendar year the employment starts in (LD3, PL6, PL13, OD16), so Leave does not grant again what was granted there and counts the days used against the yearly limits: `leaveGranted` (leave granted or taken there, in days), `onDemandUsed` (Poland, on-demand days) and `childcare188Used` (Poland, art. 188 days). A figure given replaces the one recorded; 0 removes it. Answers what is recorded. For Onboarding’s step at hire. People with Leave’s HR right only, never an app as itself.',
      optional: true,
      input: {
        type: 'object',
        properties: {
          employment: employmentRef,
          leaveGranted: { type: 'number', minimum: 0, maximum: 100 },
          onDemandUsed: { type: 'number', minimum: 0, maximum: 10 },
          childcare188Used: { type: 'number', minimum: 0, maximum: 10 },
        },
        required: ['employment'],
      },
      output: {
        type: 'object',
        properties: {
          year: { type: 'number', integer: true },
          leaveGranted: { type: 'number' },
          onDemandUsed: { type: 'number' },
          childcare188Used: { type: 'number' },
        },
        required: ['year'],
      },
      rules: [{ rule: 'atLeastOne', fields: ['leaveGranted', 'onDemandUsed', 'childcare188Used'] }],
    },
    // Added for Offboarding's stop checks (OD20, OPEN-204): yes or no per protection, never the birth or the leave.
    protection: {
      description:
        'Whether the person of an employment is protected against dismissal on `on` because of maternity (pregnancy, birth, the period after it; DE § 17 MuSchG, PL art. 177 KP) or parental leave (from the request until its end; DE § 18 BEEG, PL art. 186⁸ KP), and until when. `maternity` is null for a reader without the sick details (health data); `parental` is null where the window before the leave depends on the child’s age. Never the birth, the child or the leave itself. For a stop check before a dismissal. People with Leave’s HR right.',
      optional: true,
      input: { type: 'object', properties: { employment: employmentRef, on: date }, required: ['employment', 'on'] },
      output: {
        type: 'object',
        properties: {
          maternity: { type: ['boolean', 'null'] },
          maternityUntil: { type: ['string', 'null'], format: 'date' },
          parental: { type: ['boolean', 'null'] },
          parentalUntil: { type: ['string', 'null'], format: 'date' },
        },
        required: ['maternity', 'parental'],
      },
    },
    exit: {
      description:
        'The figures at the end of an employment (LD3, LD11, PL15, PL42, OD22, OP24): the leave year, the days or hours left at the last day (`left`, in `unit`), what payroll pays in lieu (`inLieu`) and the figures the leave or work certificate carries, by the country rules. Germany: `de.LD3.granted`, `de.LD3.taken`. Poland: leave due, used and paid in lieu also as whole days and the hours beyond them, on-demand days, releases, carer’s and unpaid leave, paternity, parental and childcare leave in days and parts, also per child (`…Parts.childN`), occasional remote work days and the art. 92 sick-pay days. Sickness figures only for a reader with the sick details (`sickDetails`). For Offboarding’s leave and work certificates and for payroll. People with Leave’s HR right, and apps HR named for the employment’s legal entity.',
      apps: true,
      input: { type: 'object', properties: { employment: employmentRef }, required: ['employment'] },
      output: {
        type: 'object',
        properties: {
          year: { type: 'number' },
          unit: { type: 'string', enum: ['days', 'hours'] },
          left: { type: 'number' },
          inLieu: { type: 'number' },
          figures: { type: 'object', properties: {}, additionalProperties: { type: 'number' }, maxProperties: 100 },
          sickDetails: { type: 'boolean', description: 'Whether sickness figures are in (sick days, art. 92 days, carer’s leave); without the sick details they are left out.' },
        },
        required: ['year', 'unit', 'left', 'inLieu', 'figures'],
      },
    },
  },
}

/**
 * `leave-return@1`, which Leave defines and holds (CE27, Till 2026-12-11): the days people came back from maternity,
 * paternity, parental or carers' leave, exactly what Art. 10(2)(e) of Directive 2023/970 needs for the joint pay
 * assessment (the share of women and men with a pay rise after such a return) and no more: one record per return
 * with the employment, its legal entity and the day, never which of the four kinds, nor the leave itself. Read by
 * HR for leave, and by an app only in an action such a person runs; `absence@1` stays free of reasons.
 */
export const leaveReturnContract: ContractDefinition = {
  label: { en: 'returns from leave', de: 'Rückkehr aus Elternzeit, Mutterschutz und Pflege', nb: 'retur fra permisjon', pl: 'powroty z urlopów' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    legalEntity: { type: 'ref', ref: 'legal-entity@1', required: true },
    returnedOn: { type: 'date', required: true },
  },
  actions: {},
}

export const CONTRACTS = { 'absence@1': absenceContract, 'absence-payroll@1': absencePayrollContract, 'leave-return@1': leaveReturnContract }
