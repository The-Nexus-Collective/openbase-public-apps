import type { ContractDefinition } from '@openbase/app-sdk'
import { AREAS, type Area } from './rules/fields'
import { TIME_RECORDS_REASONS } from './rules/payroll'

/**
 * `payroll-facts@1`, which Payroll data defines and holds: narrow answers
 * other apps of the HR suite need from payroll master data, never the data
 * itself (P3, P5, P6). Leave asks whether someone is statutorily insured
 * (who gets an eAU) and how many children under an age they have; Time asks
 * whether MiLoG records are required. A record is only that a dated area of
 * payroll data exists for an employment, never its values. Apps call as
 * themselves only where a payroll admin allowed them. A global name: the HR
 * suite is published in the App Store.
 */

const date = { type: 'string', format: 'date' } as const
const employment = { type: 'string', ref: 'employment@1' } as const

export const payrollFactsContract: ContractDefinition = {
  label: { en: 'payroll facts', de: 'Lohnfakten', nb: 'lønnsfakta', pl: 'fakty płacowe' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    area: { type: 'enum', values: [...AREAS], required: true },
    validFrom: { type: 'date', required: true },
  },
  actions: {
    insurance: {
      description:
        'How the person of an employment is health insured on a day (today when `on` is empty): `statutory`, `private` or `other`, or `unknown` when Payroll data does not know (no entry, or a country that keeps no insurance kind). In Germany only the statutorily insured get an eAU (§ 109 SGB IV); the others hand in paper (P6). Never the insurer or any number.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date }, required: ['employment'] },
      output: { type: 'object', properties: { kind: { type: 'string', enum: ['statutory', 'private', 'other', 'unknown'] } }, required: ['kind'] },
    },
    children: {
      description:
        'How many children of the person of an employment are younger than `ageUnder` years on a day, and whether the person is a single parent, as the person or HR entered them in Payroll data (P5). `known` is false when Payroll data holds no family data for the employment: the caller then keeps its own figure. Never names or birth dates.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date, ageUnder: { type: 'number', minimum: 1, maximum: 30 } }, required: ['employment', 'ageUnder'] },
      output: { type: 'object', properties: { known: { type: 'boolean' }, count: { type: 'number' }, singleParent: { type: 'boolean' } }, required: ['known', 'count', 'singleParent'] },
    },
    minimumWageRecords: {
      description:
        'Whether the employer must record the start, end and length of daily working time of an employment on a day (§ 17 (1) MiLoG), and why (`reason`): `mini-job` or `short-term` from its payroll category (§ 8 (1) SGB IV), `sector` when the legal entity is in a sector of § 2a SchwarzArbG; `above-threshold` or `above-threshold-year` when the MiLoDokV pay exception lifts that duty (§ 1 (1) MiLoDokV: regular monthly pay above the threshold, or above the lower one for the last twelve full months); `none` otherwise. `known` is false when neither category nor sector tells: the caller then keeps its own setting. Never the pay.',
      apps: true,
      input: { type: 'object', properties: { employment, on: date }, required: ['employment'] },
      // `reason` came after the first release; callers that read only `required` are unchanged.
      output: { type: 'object', properties: { known: { type: 'boolean' }, required: { type: 'boolean' }, reason: { type: 'string', enum: [...TIME_RECORDS_REASONS] } }, required: ['known', 'required'] },
    },
  },
}

/**
 * `payroll-exit@1`, which Payroll data defines and holds on its month closes:
 * what payroll knows about an employment's last month, for the exit documents
 * (OP24, OPEN-204). HR-only, unlike `payroll-facts@1`: the payroll roles of
 * the legal entity, and apps a payroll admin names for it alone (its own
 * `callers`, so an app named for the narrow facts gets nothing here). The
 * records are the closes; the action is the answer.
 */
export const payrollExitContract: ContractDefinition = {
  label: { en: 'payroll at exit', de: 'Lohndaten zum Austritt', nb: 'lønn ved fratreden', pl: 'dane płacowe przy odejściu' },
  fields: {
    legalEntity: { type: 'ref', ref: 'legal-entity@1', required: true },
    month: { type: 'string', required: true },
  },
  actions: {
    exit: {
      description:
        'What Payroll data holds about the last month of an employment, for the exit documents (OP24): the month of the exit (`month`, YYYY-MM) and whether it is closed (`closed`). Only from a closed month: the base pay in force at the exit (`payAmount`, `payCurrency`, `payInterval`: month, year or hour) and the pay components of the month (`components`), as frozen at the close. Any time: whether the master data marks a garnishment of pay on the last day (`garnishment`, null when the country keeps no such mark), what payroll noted for the exit month about garnishments (`garnishments`: bailiff or court, case number, amounts deducted) and about dues acknowledged but not paid for lack of funds (`unpaidDues`), and the children Payroll data knows with name and birth date (`children`; `childrenKnown` false without family data, names only where the country keeps them). Never bank, tax or insurance data. The payroll roles of the legal entity, and apps a payroll admin named for it.',
      apps: true,
      optional: true,
      input: { type: 'object', properties: { employment }, required: ['employment'] },
      output: {
        type: 'object',
        properties: {
          month: { type: ['string', 'null'], maxLength: 7 },
          closed: { type: 'boolean' },
          payAmount: { type: ['number', 'null'] },
          payCurrency: { type: ['string', 'null'], maxLength: 3 },
          payInterval: { type: ['string', 'null'], maxLength: 10, description: 'month, year or hour; null without pay.' },
          components: { type: 'array', maxItems: 50, items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, kind: { type: 'string', maxLength: 40 }, amount: { type: 'number' }, currency: { type: 'string', maxLength: 3 } }, required: ['name', 'kind', 'amount', 'currency'] } },
          garnishment: { type: ['boolean', 'null'] },
          garnishments: { type: ['string', 'null'], maxLength: 2000 },
          unpaidDues: { type: ['string', 'null'], maxLength: 2000 },
          childrenKnown: { type: 'boolean' },
          children: { type: 'array', maxItems: 30, items: { type: 'object', properties: { name: { type: ['string', 'null'], maxLength: 200 }, birthDate: date }, required: ['birthDate'] } },
        },
        required: ['month', 'closed', 'payAmount', 'payCurrency', 'payInterval', 'components', 'garnishment', 'garnishments', 'unpaidDues', 'childrenKnown', 'children'],
      },
    },
  },
}

/** The areas another app may propose for a person: what the person enters themself, never the payroll category. */
export const PROPOSAL_AREAS = ['tax', 'insurance', 'bank', 'family'] as const satisfies readonly Area[]

const text = (maxLength: number) => ({ type: 'string', maxLength }) as const
const byLanguage = { type: 'object' as const, properties: { en: text(300), de: text(300), pl: text(300), nb: text(300) }, required: ['en', 'de', 'pl', 'nb'] }

/**
 * `payroll-proposal@1`, which Payroll data defines and holds on its proposed
 * changes: another app hands in payroll master data a person entered there,
 * e.g. HR Onboarding's step where a new hire, often a guest before the first
 * day, enters tax, insurance and bank data (OPEN-245). Nothing is applied: it
 * becomes the person's proposal, which payroll of the legal entity confirms
 * as any other (P10). HR-only, like `payroll-exit@1`: apps a payroll admin
 * names for it alone (its own `callers`). The records are the proposals.
 */
export const payrollProposalContract: ContractDefinition = {
  label: { en: 'payroll data proposal', de: 'Vorschlag zu Lohndaten', nb: 'forslag til lønnsdata', pl: 'propozycja danych płacowych' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    area: { type: 'enum', values: [...AREAS], required: true },
    validFrom: { type: 'date', required: true },
  },
  actions: {
    fields: {
      description:
        'The fields the person of an employment may propose, as the country of its legal entity keeps them: the areas (tax, insurance, bank, family) with their labels, and per field its area, key, kind (text, enum, boolean, date, number, children, members), whether required, the check a text must pass (e.g. de-tax-id, iban), its longest length, when it applies (`when`: another field and its values as text), and the label and options with their labels in every language Payroll data speaks. For a form in the calling app; never a value. Apps a payroll admin named for it.',
      apps: true,
      optional: true,
      input: { type: 'object', properties: { employment }, required: ['employment'] },
      output: {
        type: 'object',
        properties: {
          country: { type: ['string', 'null'], maxLength: 2 },
          areas: { type: 'array', maxItems: 4, items: { type: 'object', properties: { area: { type: 'string', enum: [...PROPOSAL_AREAS] }, labels: byLanguage }, required: ['area', 'labels'] } },
          fields: {
            type: 'array',
            maxItems: 80,
            items: {
              type: 'object',
              properties: {
                area: { type: 'string', enum: [...PROPOSAL_AREAS] },
                key: text(60),
                kind: text(20),
                required: { type: 'boolean' },
                check: { type: ['string', 'null'], maxLength: 30 },
                maxLength: { type: ['number', 'null'] },
                when: { type: 'object', properties: { field: text(60), is: { type: 'array', maxItems: 20, items: text(60) } }, description: 'Only when another field has one of these values, written as text.' },
                labels: byLanguage,
                options: { type: 'array', maxItems: 20, items: { type: 'object', properties: { value: text(60), en: text(300), de: text(300), pl: text(300), nb: text(300) }, required: ['value', 'en', 'de', 'pl', 'nb'] } },
              },
              required: ['area', 'key', 'kind', 'required', 'labels', 'options'],
            },
          },
        },
        required: ['country', 'areas', 'fields'],
      },
    },
    propose: {
      description:
        'Hands in a change to the payroll master data of one employment on behalf of its person (`person`, the Openbase account the employment belongs to: the caller passes the person its own record is about, e.g. the onboarding run\'s): the fields of one area from a day (today when empty), only those the person may propose, each checked by the country (German tax ID and social security number with their check digits, IBAN, Polish tax office, PESEL of family members). Nothing is applied: it waits as the person\'s proposal until payroll of the legal entity confirms it, through the Approvals app or in Payroll data. Refused when the employment is not the person\'s. Answers the proposal and its state. Apps a payroll admin named for it.',
      apps: true,
      optional: true,
      input: {
        type: 'object',
        properties: {
          employment,
          person: text(200),
          area: { type: 'string', enum: [...PROPOSAL_AREAS] },
          validFrom: date,
          // Plain fields by key (null clears one); the lists of children (Germany) and insured family members (Poland) as the country keeps them.
          changes: {
            type: 'object',
            maxProperties: 40,
            properties: {
              children: { type: 'array', maxItems: 20, items: { type: 'object', properties: { birthDate: date, proofOn: date }, required: ['birthDate'] } },
              members: { type: 'array', maxItems: 20, items: { type: 'object', properties: { relation: text(20), name: text(200), birthDate: date, nationalId: text(20) }, required: ['relation', 'name', 'birthDate'] } },
            },
            additionalProperties: { type: ['string', 'number', 'boolean', 'null'], maxLength: 300 },
          },
          language: text(10),
        },
        required: ['employment', 'person', 'area', 'changes'],
      },
      output: { type: 'object', properties: { id: text(200), state: text(20) }, required: ['id', 'state'] },
    },
  },
}

export const CONTRACTS = { 'payroll-facts@1': payrollFactsContract, 'payroll-exit@1': payrollExitContract, 'payroll-proposal@1': payrollProposalContract }
