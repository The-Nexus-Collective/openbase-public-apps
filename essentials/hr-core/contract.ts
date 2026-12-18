import type { ContractDefinition, ContractValueSchema } from '@openbase/app-sdk'
import { SYSTEM_CATEGORIES } from './shared/documents'
import { CONTRACT_KINDS, EXIT_TYPES, PL_EXIT_MODES, PROBATION_OUTCOMES } from './shared/exits'
import { COMPONENT_KINDS, PAY_INTERVALS, PAY_REASONS, RECURRENCES } from './shared/pay'
import { GENDER_DIMENSIONS, GENDER_MEASURES } from './shared/gender-figures'
import { COLLECTIVE_BINDINGS, GENDERS, PLANNED_REASONS, RELATIONSHIPS, TEAM_KINDS, WORK_MODES, WORKING_TIME_KINDS } from './shared/hr'
import { NATIONAL_ID_TYPES } from './shared/national-ids'
import { ASKABLE_DETAILS } from './shared/payroll-details'
import { MAX_CHECKUP_LENGTH, MAX_CHECKUPS } from './shared/legal-facts'
import { PL_DISABILITY_CLASSES } from './shared/disability'

/**
 * The contracts HR Core defines and holds (ADR 0007). Global names: HR Core is
 * published in the App Store. Fields naming records of another contract say
 * which (ADR 0016); HR Core holds every one of them itself.
 */

const date = { type: 'string', format: 'date' } as const
const text = (maxLength: number) => ({ type: 'string', maxLength }) as const
/** Gross money as the holder keeps it: a decimal with at most two places as text, and the ISO currency, e.g. { "amount": "4250.00", "currency": "EUR" }. */
const money: ContractValueSchema = {
  type: 'object',
  properties: { amount: { type: 'string', minLength: 1, maxLength: 16 }, currency: { type: 'string', minLength: 3, maxLength: 3 } },
  required: ['amount', 'currency'],
}

// Added within @1 (OPEN-267 #32): optional for holders, for every contract whose fields take a fixed list of values.
const names: ContractDefinition['actions'][string] = {
  description:
    'The holder’s names for the values of the contract’s enum fields, in every language it speaks, so an app reading these records shows the same word the holder shows instead of translating the values itself. `fields` maps each enum field to its values and each value to its names by language tag, e.g. `{ "fields": { "relationship": { "intern": { "en": "Intern", "de": "Praktikant" } } } }`. Show `names[language] ?? names.en`; a value the holder does not name (one added later) keeps the reader’s own word. Answers the same to every caller and changes only with a new release of the holder, so a reader may keep it for the day.',
  input: { type: 'object', properties: {} },
  output: {
    type: 'object',
    properties: {
      fields: {
        type: 'object',
        properties: {},
        maxProperties: 20,
        additionalProperties: {
          type: 'object',
          properties: {},
          maxProperties: 100,
          additionalProperties: { type: 'object', properties: {}, maxProperties: 20, additionalProperties: { type: 'string', minLength: 1, maxLength: 200 } },
        },
      },
    },
    required: ['fields'],
  },
  optional: true,
  apps: true,
}

export const employeeContract: ContractDefinition = {
  label: { en: 'employees', de: 'Mitarbeitende', nb: 'ansatte', pl: 'pracownicy' },
  fields: {
    firstName: { type: 'string', required: true },
    lastName: { type: 'string', required: true },
    displayName: { type: 'string' },
    // Added while apps used employee@1 in live: the academic title before the name (Dr.), for payroll and letters.
    title: { type: 'string' },
    account: { type: 'person' },
    // Added while apps used employee@1 in live (OPEN-245): optional for holders. The guest the person is before the start (guestInvited); cleared once `account` is set, so readers take `account ?? accountGuest`.
    accountGuest: { type: 'person' },
    workEmail: { type: 'string' },
  },
  actions: {
    // Added while apps used employee@1 in live (ADR 0007 §7, ADR 0015): optional for holders; a person sends the document, so not for apps as themselves.
    file: {
      description:
        'Files a document into the person’s personnel file: a signed contract, a payslip, a certificate, a reference. `document` is a file grant of the calling app for the calling person; the holder keeps a copy of the bytes, so the file stays whatever the calling app does later. `category` is a system category of the file: contract, reference, payroll, identity, qualification, health, correspondence or other; the holder decides who besides HR sees it and how long it is kept. Only HR of the person may file (health data only HR with the personal-details right), or the person themself where the category lets them upload. With `acknowledge` the person is asked to confirm reading it; `notify: false` files it without telling the person. `part` (a to e) places it in a part of a Polish personnel file (A recruitment and medical checks, B course of the employment, C its end, D penalties, E sobriety checks); left out, the holder takes the category’s default part where the file has parts; pay and working-time records stay outside them. Answers the holder’s id of the filed document.',
      input: {
        type: 'object',
        properties: {
          employee: { type: 'string', ref: 'employee@1' },
          document: { type: 'string', format: 'document' },
          category: { type: 'string', enum: [...SYSTEM_CATEGORIES] },
          title: text(200),
          date,
          comment: text(2000),
          validUntil: date,
          acknowledge: { type: 'boolean' },
          notify: { type: 'boolean' },
          // Added for Polish files (PL41, OPEN-200): a to e; left out, the category's default part where the file has parts.
          part: { type: 'string', enum: ['a', 'b', 'c', 'd', 'e'] },
        },
        required: ['employee', 'document', 'category', 'title'],
      },
      output: { type: 'object', properties: { id: text(100) }, required: ['id'] },
      target: 'employee',
      optional: true,
    },
    // Added for Onboarding (O2, OPEN-200): optional for holders. A person runs it: the OS manages members only in actions a signed-in person runs.
    invite: {
      description:
        'Invites the person’s Openbase account by their work email, in `language` (en, de, pl or nb), with the role member, e.g. from a welcome step. Only HR of the person, in an action they run: the OS manages members only for a signed-in person, so an app acting as itself is refused. Answers `status`: invited, member (already in), has_account, left, no_email, not_hr, failed, or not_chosen while no workspace admin lets the holder manage members.',
      input: {
        type: 'object',
        properties: { employee: { type: 'string', ref: 'employee@1' }, language: { type: 'string', enum: ['en', 'de', 'pl', 'nb'] } },
        required: ['employee', 'language'],
      },
      output: {
        type: 'object',
        properties: {
          employee: { type: 'string', ref: 'employee@1' },
          status: { type: 'string', enum: ['invited', 'member', 'has_account', 'left', 'no_email', 'not_hr', 'failed', 'not_chosen'] },
        },
        required: ['employee', 'status'],
      },
      target: 'employee',
      optional: true,
    },
    // Added for Onboarding's guest invite (O3, OPEN-200): the app that invited the guest tells the holder who they are.
    guestInvited: {
      description:
        'Tells the holder which guest another app invited at the person’s private email before the start (e.g. Onboarding’s pre-boarding run), so the person’s account status reads guest and Turn into employee later makes that guest the account. `guest` is the person id `ctx.people.inviteGuest` answered, a guest of the workspace. Only HR of the person, in an action they run; never an app acting as itself. Answers the account status.',
      input: { type: 'object', properties: { employee: { type: 'string', ref: 'employee@1' }, guest: { type: 'string', format: 'uuid' } }, required: ['employee', 'guest'] },
      output: {
        type: 'object',
        properties: { employee: { type: 'string', ref: 'employee@1' }, status: { type: 'string', enum: ['none', 'guest', 'invited', 'joined'] } },
        required: ['employee', 'status'],
      },
      target: 'employee',
      optional: true,
    },
    // Added for Onboarding's guest invite (O22, OPEN-200): optional for holders; never for apps as themselves.
    privateEmail: {
      description:
        'The person’s private email, for a guest invite before the start: only HR of the person with the personal-details right, in an action they run; never the person, managers or an app acting as itself. `email` is null when the holder has none. Keep no copy.',
      input: { type: 'object', properties: { employee: { type: 'string', ref: 'employee@1' } }, required: ['employee'] },
      output: { type: 'object', properties: { employee: { type: 'string', ref: 'employee@1' }, email: { type: ['string', 'null'], maxLength: 320 } }, required: ['employee', 'email'] },
      target: 'employee',
      optional: true,
    },
  },
  // reduced: the retention period passed and the person is the small record; erased: the record is deleted right after. Apps holding copies erase theirs on both.
  // erasure (ADR 0093): the person and their employments are erased for good, so apps forget what their journals keep.
  states: { joining: {}, active: {}, departing: {}, former: {}, reduced: {}, erased: { erasure: true } },
  events: {
    joining: { when: 'enters joining' },
    joined: { when: 'enters active' },
    departing: { when: 'enters departing' },
    left: { when: 'enters former' },
    reduced: { when: 'enters reduced' },
    erased: { when: 'enters erased' },
    changed: {},
  },
}

export const employmentContract: ContractDefinition = {
  label: { en: 'employments', de: 'Beschäftigungen', nb: 'arbeidsforhold', pl: 'zatrudnienia' },
  fields: {
    employee: { type: 'ref', ref: 'employee@1', required: true },
    legalEntity: { type: 'ref', ref: 'legal-entity@1', required: true },
    personnelNumber: { type: 'string' },
    relationship: { type: 'enum', values: [...RELATIONSHIPS] },
    startDate: { type: 'date', required: true },
    seniorityDate: { type: 'date' },
    /**
     * The day from which the person's leave seniority counts as one unbroken
     * stretch, as HR enters it from proofs: the start moved back by the
     * earlier jobs, school and other periods the law credits (Poland's staż
     * urlopowy, PQ3). N years are reached N years after it; how many years
     * matter is the reader's country rule (Poland: 26 days from 10). Empty
     * when HR credited nothing. Read by Leave; never the proofs themselves.
     */
    leaveSeniorityFrom: { type: 'date' },
    probationEndDate: { type: 'date' },
    contractEndDate: { type: 'date' },
    exitDate: { type: 'date' },
    lastWorkingDay: { type: 'date' },
    exitType: { type: 'enum', values: [...EXIT_TYPES] },
    // Added for Poland's work certificate (OP19, OPEN-200): how the employment ends and the provision named, read like exitType.
    exitMode: { type: 'enum', values: [...PL_EXIT_MODES] },
    exitLegalBasis: { type: 'string' },
    // Added for Offboarding's notice anchor (OPEN-233): the day the notice was received, read like exitType.
    noticeReceivedOn: { type: 'date' },
    // Added for the PL packs (OP2, OPEN-200): indefinite, fixed-term or Poland's trial contract; read like the contract terms.
    contractKind: { type: 'enum', values: [...CONTRACT_KINDS] },
    probationOutcome: { type: 'enum', values: [...PROBATION_OUTCOMES] },
    previous: { type: 'ref' },
    team: { type: 'ref', ref: 'team@1' },
    manager: { type: 'ref', ref: 'employee@1' },
    location: { type: 'ref', ref: 'location@1' },
    jobTitle: { type: 'string' },
    // Added within @1 (Compensation C2, 2026-12-10): the job of the catalog the job title names, from the org entry valid today.
    job: { type: 'ref', ref: 'job@1' },
    costCenter: { type: 'string' },
    dottedLineManager: { type: 'ref', ref: 'employee@1' },
    workMode: { type: 'enum', values: [...WORK_MODES] },
    jobDescription: { type: 'text' },
    collectiveAgreement: { type: 'string' },
    // Added within @1 (Compensation CD14, Till 2026-12-11): Germany, an executive under § 5(3) BetrVG, whom the works council does not represent; read like the contract terms (the person and their HR).
    executive: { type: 'boolean' },
  },
  actions: {
    names,
    hire: {
      description:
        'Hires someone: a new employment from `startDate`, for a person already known (`employee`, e.g. a rehire or a move to another legal entity of the group) or a new person (`firstName` and `lastName`). Without `legalEntity` the employment belongs to the legal entity of its `location`, or else to the workspace’s default legal entity. Answers the new employment.',
      input: {
        type: 'object',
        properties: {
          employee: { type: 'string', ref: 'employee@1' },
          firstName: text(100),
          lastName: text(100),
          displayName: text(200),
          workEmail: text(320),
          account: { type: 'string', format: 'uuid' },
          legalEntity: { type: 'string', ref: 'legal-entity@1' },
          personnelNumber: text(40),
          relationship: { type: 'string', enum: [...RELATIONSHIPS] },
          startDate: date,
          seniorityDate: date,
          probationEndDate: date,
          contractEndDate: date,
          exitDate: date,
          previous: { type: 'string', ref: 'employment@1' },
          team: { type: 'string', ref: 'team@1' },
          manager: { type: 'string', ref: 'employee@1' },
          location: { type: 'string', ref: 'location@1' },
          jobTitle: text(200),
        },
        required: ['startDate'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'employment@1' } }, required: ['id'] },
      target: 'employee',
      rules: [
        { rule: 'exactlyOne', fields: ['employee', 'lastName'] },
        { rule: 'notBefore', field: 'exitDate', other: 'startDate' },
        { rule: 'notBefore', field: 'contractEndDate', other: 'startDate' },
        { rule: 'notBefore', field: 'probationEndDate', other: 'startDate' },
      ],
    },
    // Added while apps used employment@1 in live: optional for holders, and callable by apps as themselves from the start.
    ageBands: {
      description:
        'The age bands of the employment’s person for every day from `from` to `to` (at most 366 days), never the date of birth: runs of days (`from`, `to`, both included) with `under` 15, 16, 17 or 18, the lowest age the person has not reached yet, or null from 18 on. No bands when the holder does not know the date of birth. For rules about young workers (JArbSchG, Polish młodociani) and leave by age. Apps acting as themselves call it for employments HR lets them read; among people only the person and HR with the personal-details right, never managers. Someone born on 29 February reaches an age, in a year without it, on the day the country of the employment’s legal entity gives: 28 February in Poland (art. 112 KC), 1 March in Germany and without a country (§ 188 BGB). A band boundary falls on the day the person turns 15, 16, 17 or 18, so for a young worker it shows their birthday: treat the bands as personal data.',
      input: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, from: date, to: date },
        required: ['employment', 'from', 'to'],
      },
      output: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          from: date,
          to: date,
          bands: {
            type: 'array',
            maxItems: 5,
            items: {
              type: 'object',
              properties: { from: date, to: date, under: { type: ['number', 'null'], minimum: 15, maximum: 18, integer: true } },
              required: ['from', 'to', 'under'],
            },
          },
        },
        required: ['employment', 'from', 'to', 'bands'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    // Added for Payroll data's checks at night (OPEN-194): optional for holders, callable by apps as themselves; answers without values.
    missingPersonalDetails: {
      description:
        'Which of the named `fields` of personal-details@1 hold no value for the employment’s person: field names only, never a value. Askable: birthName, dateOfBirth, birthPlace, birthCountry, gender, nationality, nationalId, street, postalCode, city, country; never the disability, since whether one is recorded is health data. The caller decides which fields its country and case need. Apps acting as themselves call it for employments HR lets them read; among people only the person and HR with the personal-details right.',
      input: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          fields: { type: 'array', minItems: 1, maxItems: 11, items: { type: 'string', enum: [...ASKABLE_DETAILS] } },
        },
        required: ['employment', 'fields'],
      },
      output: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          missing: { type: 'array', maxItems: 11, items: { type: 'string', enum: [...ASKABLE_DETAILS] } },
        },
        required: ['employment', 'missing'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    reachesAge: {
      description:
        'Whether the employment’s person has reached `age` on `from` (`reached`) or reaches it on a later day up to `to` (`reaches`), never the date of birth. The range is whole calendar months (from the first of a month to the last day of a month), at most 12, so the answer shows at most the month and year of birth. Both are null when the holder does not know the date of birth; someone born on 29 February reaches an age as ageBands says. For rules that end or start at an age, e.g. Poland’s relief for people under 26. Apps acting as themselves call it for employments HR lets them read; among people only the person and HR with the personal-details right.',
      input: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, age: { type: 'number', minimum: 1, maximum: 120, integer: true }, from: date, to: date },
        required: ['employment', 'age', 'from', 'to'],
      },
      output: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          age: { type: 'number' },
          from: date,
          to: date,
          reached: { type: ['boolean', 'null'] },
          reaches: { type: ['boolean', 'null'] },
        },
        required: ['employment', 'age', 'from', 'to', 'reached', 'reaches'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    // Added for Onboarding's and Offboarding's country packs (O18, OPEN-200): optional for holders; yes or no, never the values behind them.
    workPermit: {
      description:
        'Whether the employment’s person needs a work or residence permit (`needed`) and whether it is valid on `on` (`valid`; null when none is needed, true when it has no end), never its kind or end. For a start step that checks the right to work. Apps acting as themselves call it for employments HR lets them read; among people only the person and HR with the personal-details right.',
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' }, on: date }, required: ['employment', 'on'] },
      output: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, on: date, needed: { type: 'boolean' }, valid: { type: ['boolean', 'null'] } },
        required: ['employment', 'on', 'needed', 'valid'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    severeDisability: {
      description:
        'Whether the employment’s person counts as severely disabled on `on` (a degree of 50 or more, or equal status, valid that day), never the degree: for the special protection against dismissal in an exit step. Health data, so only HR of the person with the personal-details right, in an action they run; never managers or an app acting as itself.',
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' }, on: date }, required: ['employment', 'on'] },
      output: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, on: date, severe: { type: 'boolean' } },
        required: ['employment', 'on', 'severe'],
      },
      target: 'employment',
      optional: true,
    },
    // Added for the PL packs' fixed-term checks (art. 25¹ KP, OP2, OPEN-200): optional for holders; counts only.
    fixedTerms: {
      description:
        'The kind of contract of the employment (indefinite, fixed-term, trial) and the fixed-term contracts of the same person with the same legal entity as art. 25¹ KP counts them: `contracts` (each fixed-term employment one, each extension of its end another; trial contracts not) and `days` (their total length, start to end). The limits (Poland: 33 months, 3 contracts) are the reader’s country rules. Apps acting as themselves call it for employments HR lets them read; among people the person and HR of the person, never managers.',
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' } }, required: ['employment'] },
      output: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          contractKind: { type: 'string', enum: [...CONTRACT_KINDS] },
          contracts: { type: 'number', minimum: 0, integer: true },
          days: { type: 'number', minimum: 0, integer: true },
        },
        required: ['employment', 'contractKind', 'contracts', 'days'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    // Added for Compensation's reward letters (Till, 2026-12-11): optional for holders; who reads the pay, as HR Core enforces it.
    // Added for the HR apps' imports (Till, 2026-12-18): people without work email or personnel number are found by name and date of birth, which never leaves HR Core.
    identify: {
      description:
        'For up to 100 people as a file names them, the employment each one means, never a value about them: by personnel number, by work email (the person’s running employment, else the latest), or by first and last name (`firstName` and `lastName`, or both in `name` as "First Last" or "Last, First") together with the date of birth; each within the legal entity `legalEntity` names (its name, or its country code when it is the only legal entity there), since personnel numbers are unique only within a legal entity. Names compare ignoring case, spaces, punctuation and accents; the date of birth must be equal. Each item answers its `key`, `found` (`one`, `none`, `several`, or `unknownEntity` when no legal entity has that name) and the employment when exactly one matches: a personnel number in several legal entities, or a person with several running employments, is `several`, never the first. A name without a date of birth finds nobody. Among people whoever may read the employment; by date of birth only HR of the person with the personal-details right, and `birthDates` says whether the caller has that right anywhere. Not for apps acting as themselves.',
      input: {
        type: 'object',
        properties: {
          people: {
            type: 'array',
            minItems: 1,
            maxItems: 100,
            items: {
              type: 'object',
              properties: {
                key: { type: 'string', maxLength: 400 },
                personnelNumber: { type: 'string', maxLength: 60 },
                workEmail: { type: 'string', maxLength: 320 },
                firstName: { type: 'string', maxLength: 100 },
                lastName: { type: 'string', maxLength: 100 },
                name: { type: 'string', maxLength: 200 },
                dateOfBirth: { type: 'string', format: 'date' },
                legalEntity: { type: 'string', maxLength: 200 },
              },
              required: ['key'],
            },
          },
        },
        required: ['people'],
      },
      output: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            maxItems: 100,
            items: {
              type: 'object',
              properties: { key: { type: 'string', maxLength: 400 }, found: { type: 'string', enum: ['one', 'none', 'several', 'unknownEntity'] }, employment: { type: 'string', ref: 'employment@1' } },
              required: ['key', 'found'],
            },
          },
          birthDates: { type: 'boolean' },
        },
        required: ['items', 'birthDates'],
      },
      optional: true,
    },
    payManagers: {
      description:
        'For up to 100 employments (refs) the caller reads, the accounts of the managers who read each one’s pay as its legal entity says: none, the line manager, or everyone above in the reporting line; nobody once the employment ended. Each item names the employment as it was given. For apps that show pay documents (reward letters) to exactly the people who read the pay. Apps acting as themselves call it for employments HR lets them read; among people whoever may read the employment.',
      input: { type: 'object', properties: { employments: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'string', maxLength: 300 } } }, required: ['employments'] },
      output: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            maxItems: 100,
            items: { type: 'object', properties: { employment: { type: 'string', maxLength: 300 }, managers: { type: 'array', maxItems: 200, items: { type: 'string', format: 'uuid' } } }, required: ['employment', 'managers'] },
          },
        },
        required: ['items'],
      },
      optional: true,
      apps: true,
    },
    // Added for Onboarding's legal packs (OD9, OD11, OP4, OPEN-200): optional for holders; facts of the job, nothing about the person.
    jobFacts: {
      description:
        'What HR Core knows about the job of the employment, from the job title list: whether it is food work (`foodWork`; Germany § 42 IfSG, Poland the sanitary-epidemiological certificate) and the occasions of its occupational check-ups (`checkups`, ArbMedVV), never anything about the person. `foodWork` is null and `checkupsSet` false (with `checkups` empty) when the job title is not in the list or HR left the value open there, so the reader leaves the decision to HR; `checkupsSet` true with no `checkups` means the job has none. Apps acting as themselves call it for employments HR lets them read; among people whoever may read the employment.',
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' } }, required: ['employment'] },
      output: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          foodWork: { type: ['boolean', 'null'] },
          checkupsSet: { type: 'boolean' },
          checkups: { type: 'array', maxItems: MAX_CHECKUPS, items: { type: 'string', maxLength: MAX_CHECKUP_LENGTH } },
        },
        required: ['employment', 'foodWork', 'checkupsSet', 'checkups'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    extraLeave: {
      description:
        'Whether the employment’s person is owed extra leave for a disability on `on`, and from when (`since`): Germany a degree of 50 or more (§ 208 SGB IX), not equal status alone (§ 151 (3)), from its recognition; Poland a moderate or severe degree, one year after its recognition (art. 19 of the act on vocational rehabilitation); elsewhere never. Never the degree or the class. For Leave’s extra days. Apps acting as themselves only once HR names them for facts from health data; among people HR of the person with the personal-details right.',
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' }, on: { type: 'string', format: 'date' } }, required: ['employment', 'on'] },
      output: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, entitled: { type: 'boolean' }, since: { type: ['string', 'null'], format: 'date' } },
        required: ['employment', 'entitled', 'since'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
    polishRetention: {
      description:
        'How long the employee documentation of the employment is kept in Poland (art. 94 pkt 9b KP, PL32): `years` 10, or 50 for an employment begun before 1999, or 1999–2018 unless HR marked the ZUS OSW statement and RIA reports filed; null when the legal entity is not in Poland. `deleteFrom` the first day it may be destroyed once the employment ended: after that period and the month in which the former employee may collect it (art. 94⁷ KP); 50 years count from the day it ended, 10 from the end of the year it ended, or of the year HR says the ZUS RIA report was filed; null while it runs. For apps keeping their own records of it (working time, leave, pay). Apps acting as themselves call it for employments HR lets them read; among people whoever may read the employment.',
      input: { type: 'object', properties: { employment: { type: 'string', ref: 'employment@1' } }, required: ['employment'] },
      output: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, years: { type: ['number', 'null'] }, deleteFrom: { type: ['string', 'null'], format: 'date' } },
        required: ['employment', 'years', 'deleteFrom'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
  },
  states: { hired: {}, active: {}, leaving: {}, left: { final: true } },
  events: {
    hired: { when: 'enters hired' },
    started: { when: 'enters active' },
    leaving: { when: 'enters leaving' },
    left: { when: 'enters left' },
    changed: {},
  },
}

export const legalEntityContract: ContractDefinition = {
  label: { en: 'legal entities', de: 'Gesellschaften', nb: 'juridiske enheter', pl: 'podmioty prawne' },
  fields: {
    name: { type: 'string', required: true },
    country: { type: 'string' },
    fullTimeHours: { type: 'number' },
    currency: { type: 'string' },
    dissolvedOn: { type: 'date' },
    // Added for Onboarding's and Offboarding's country packs (O18, OPEN-200).
    /** Germany's § 2a SchwarzArbG sectors: the statement of terms on paper, ID carried at work. */
    undeclaredWorkSector: { type: 'boolean' },
    /** A works council (or employee representation) is heard before dismissals. Kept from works-council@1 once HR enters one: true while one is in effect. */
    worksCouncil: { type: 'boolean' },
    // Added for Compensation's information route (§ 14 EntgTranspG, CD3) and other apps' agreement rules.
    /** none, bound (by a collective agreement) or applying (one without being bound). */
    collectiveBinding: { type: 'enum', values: [...COLLECTIVE_BINDINGS] },
    /** The name of the agreement that binds or is applied. */
    collectiveAgreement: { type: 'string' },
    // Added for Onboarding's legal packs (OD14, OP9, OPEN-200). Not set: HR decides.
    /** Poland: it uses monitoring or sobriety checks (art. 22² ff. KP). */
    monitoring: { type: 'boolean' },
    /** What new hires are told about that monitoring. */
    monitoringTerms: { type: 'text' },
    /** Germany: the statutory postings that apply, of agg, arbzg, muschg and jarbschg. */
    postings: { type: 'list' },
    /** Where its people find the postings. */
    postingsUrl: { type: 'url' },
    // Added while apps used legal-entity@1 in live (OPEN-209): the day of a person or of the company, where no location names one.
    /** The IANA time zone its days are counted in: its main location's (the oldest of its locations with a time zone), else the default legal entity's. Empty when no location has one. */
    timeZone: { type: 'string' },
    /** The workspace's default legal entity (the oldest): hires without a legal entity go there, and its time zone counts the days that belong to no person and no other legal entity. */
    isDefault: { type: 'boolean' },
  },
  actions: { names },
}

export const teamContract: ContractDefinition = {
  label: { en: 'teams', de: 'Teams', nb: 'team', pl: 'zespoły' },
  fields: {
    name: { type: 'string', required: true },
    kind: { type: 'enum', values: [...TEAM_KINDS] },
    parent: { type: 'ref' },
    lead: { type: 'ref', ref: 'employee@1' },
    coLead: { type: 'ref', ref: 'employee@1' },
    deputyLead: { type: 'ref', ref: 'employee@1' },
    code: { type: 'string' },
    costCenter: { type: 'string' },
  },
  actions: { names },
}

export const locationContract: ContractDefinition = {
  label: { en: 'locations', de: 'Standorte', nb: 'lokasjoner', pl: 'lokalizacje' },
  fields: {
    name: { type: 'string', required: true },
    street: { type: 'string' },
    postalCode: { type: 'string' },
    city: { type: 'string' },
    country: { type: 'string' },
    legalEntity: { type: 'ref', ref: 'legal-entity@1' },
    holidayCalendar: { type: 'string' },
    timeZone: { type: 'string' },
    fullTimeHours: { type: 'number' },
    currency: { type: 'string' },
    latitude: { type: 'number' },
    longitude: { type: 'number' },
    // Added for thresholds counted per establishment (§ 12(1) EntgTranspG, BetrVG; CD12).
    /** The establishment@1 the location belongs to; empty: it counts with its legal entity's other locations. */
    establishment: { type: 'ref', ref: 'establishment@1' },
  },
  actions: {},
}

export const workingTimeContract: ContractDefinition = {
  label: { en: 'working times', de: 'Arbeitszeiten', nb: 'arbeidstider', pl: 'czasy pracy' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    validFrom: { type: 'date', required: true },
    validTo: { type: 'date' },
    model: { type: 'string' },
    kind: { type: 'enum', values: [...WORKING_TIME_KINDS] },
    hoursMon: { type: 'number' },
    hoursTue: { type: 'number' },
    hoursWed: { type: 'number' },
    hoursThu: { type: 'number' },
    hoursFri: { type: 'number' },
    hoursSat: { type: 'number' },
    hoursSun: { type: 'number' },
    weeklyHours: { type: 'number' },
    daysPerWeek: { type: 'number' },
    fullTimeHours: { type: 'number' },
    fte: { type: 'number' },
    /** Germany's statutory minimum (§ 3 BUrlG) for the days worked a week; a hint for German legal entities only, never a rule elsewhere (PQ2). */
    statutoryLeave: { type: 'number' },
    leaveEntitlement: { type: 'number' },
  },
  actions: {
    names,
    plannedHours: {
      description:
        'The target hours of one employment on one day: the working time valid that day, with the public holidays of the employment’s location and the company’s own days (such as 24 December as a half day) applied. `reason` says why: working, day-off, holiday, company-day, released (after the last working day, before the end), not-employed or no-working-time. Apps acting as themselves call personDays instead (one day: from = to).',
      input: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, date },
        required: ['employment', 'date'],
      },
      output: {
        type: 'object',
        properties: {
          date,
          hours: { type: 'number', minimum: 0, maximum: 24 },
          scheduled: { type: 'number', minimum: 0, maximum: 24 },
          reason: { type: 'string', enum: [...PLANNED_REASONS] },
          holiday: text(100),
          companyDay: text(200),
        },
        required: ['date', 'hours', 'scheduled', 'reason'],
      },
      target: 'employment',
    },
    // Added to working-time@1 while apps used it in live: optional for holders, and the one action apps call as themselves (plannedHours cannot gain `apps` within @1).
    personDays: {
      description:
        'The target hours of one employment for every day from `from` to `to` (at most 366 days), each as plannedHours answers it, with the total: which days the person works (the weekday hours of the working time valid that day, multi-week models included), which are days off, public holidays of their location and company days (half days have `hours` below `scheduled`). For leave and time apps that count a range in one call, also from their schedules and triggers as themselves, for employments HR lets them read.',
      input: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, from: date, to: date },
        required: ['employment', 'from', 'to'],
      },
      output: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          from: date,
          to: date,
          total: { type: 'number', minimum: 0 },
          days: {
            type: 'array',
            maxItems: 366,
            items: {
              type: 'object',
              properties: {
                date,
                hours: { type: 'number', minimum: 0, maximum: 24 },
                scheduled: { type: 'number', minimum: 0, maximum: 24 },
                reason: { type: 'string', enum: [...PLANNED_REASONS] },
                holiday: text(100),
                companyDay: text(200),
              },
              required: ['date', 'hours', 'scheduled', 'reason'],
            },
          },
        },
        required: ['employment', 'from', 'to', 'total', 'days'],
      },
      target: 'employment',
      optional: true,
      apps: true,
    },
  },
}

/**
 * One dated org entry of an employment (ADR 0007 §3): team, manager,
 * location, job title and cost centre from `validFrom`, until the next entry.
 * Defined with its first reader, HR Analytics, which answers who was where
 * on a past day and what changed in a timeframe. With costs split across
 * cost centres, `costCenter` is the largest share and `costShares` the whole
 * split, one `code=share` in percent each, e.g. `["4100=60", "4200=40"]`,
 * largest first and adding up to 100 (the share follows the last `=`).
 */
export const orgAssignmentContract: ContractDefinition = {
  label: { en: 'org assignments', de: 'Organisationszuordnungen', nb: 'organisasjonstilknytninger', pl: 'przypisania organizacyjne' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    validFrom: { type: 'date', required: true },
    validTo: { type: 'date' },
    team: { type: 'ref', ref: 'team@1' },
    manager: { type: 'ref', ref: 'employee@1' },
    location: { type: 'ref', ref: 'location@1' },
    workMode: { type: 'enum', values: [...WORK_MODES] },
    jobTitle: { type: 'string' },
    // Added within @1 (Compensation C2, 2026-12-10): the job of the catalog, set when the job title is one of HR Core's list.
    job: { type: 'ref', ref: 'job@1' },
    costCenter: { type: 'string' },
    dottedLineManager: { type: 'ref', ref: 'employee@1' },
    costShares: { type: 'list' },
  },
  actions: {
    names,
    // Added within @1 (Compensation C5, 2026-12-10): optional for holders; a person runs it, never an app as itself.
    changeJob: {
      description:
        'Gives an employment another job of the catalog from `validFrom`, e.g. a promotion agreed in a compensation review: a dated org entry with the job’s title, the other values as they are that day. Only HR of the person, in an action they run; never an app acting as itself. Refused when an org entry later than `validFrom` exists (change that one first). `key` makes the call write once: the same key for the same employment answers the entry it wrote, with `repeated: true`. The approval, where one is needed, is the calling app’s.',
      input: {
        type: 'object',
        properties: { employment: { type: 'string', ref: 'employment@1' }, validFrom: date, job: { type: 'string', ref: 'job@1' }, key: { type: 'string', minLength: 1, maxLength: 200 } },
        required: ['employment', 'validFrom', 'job', 'key'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'org-assignment@1' }, repeated: { type: 'boolean' } }, required: ['id', 'repeated'] },
      target: 'employment',
      optional: true,
    },
  },
}

/**
 * One dated base pay of an employment (ADR 0007 §3): a monthly or yearly
 * salary or an hourly wage from `validFrom`, until the next entry. Defined
 * with its first reader, HR Analytics. Only the person, HR with the pay
 * right, the managers the legal entity lets read it and the apps HR names
 * among those that read pay (none by default). A year's base pay is a monthly
 * salary times `paymentsPerYear` (12 when empty), a yearly one as it is, an
 * hourly wage times the weekly hours of `working-time@1` times 52.
 */
export const compensationContract: ContractDefinition = {
  label: { en: 'base pay', de: 'Grundvergütung', nb: 'grunnlønn', pl: 'wynagrodzenie zasadnicze' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    validFrom: { type: 'date', required: true },
    validTo: { type: 'date' },
    amount: { type: 'money', required: true },
    interval: { type: 'enum', values: [...PAY_INTERVALS], required: true },
    paymentsPerYear: { type: 'number' },
    reason: { type: 'enum', values: [...PAY_REASONS] },
  },
  actions: {
    names,
    // Added within @1 (ADR 0007 §7, Compensation C5, 2026-12-10): optional for holders; a person runs it, never an app as itself.
    adjust: {
      description:
        'Sets an employment’s base pay from `validFrom` as a dated entry, e.g. a raise agreed in a compensation review or the pay at hire: gross per `interval` (month, year, hour), with the salaries a year for a monthly salary (12 to 15), a `reason` and a `note`. Only HR of the person with HR Core’s pay right, in an action they run; never an app acting as itself. An entry from the same day today or before is corrected; refused when an entry later than `validFrom` exists (change that one first). `key` makes the call write once: the same key for the same employment answers the entry it wrote, with `repeated: true`.',
      input: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          validFrom: date,
          amount: money,
          interval: { type: 'string', enum: [...PAY_INTERVALS] },
          paymentsPerYear: { type: 'number', minimum: 12, maximum: 15, integer: true },
          reason: { type: 'string', enum: [...PAY_REASONS] },
          note: text(1000),
          key: { type: 'string', minLength: 1, maxLength: 200 },
        },
        required: ['employment', 'validFrom', 'amount', 'interval', 'key'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'compensation@1' }, repeated: { type: 'boolean' } }, required: ['id', 'repeated'] },
      target: 'employment',
      optional: true,
    },
  },
}

/**
 * Pay beyond the base pay of an employment (ADR 0007 §3): an allowance, a
 * benefit in kind or a company car (its taxable value) paid `monthly`,
 * `quarterly`, `half-yearly` or `yearly` from `validFrom` until `validTo`
 * (empty: until further notice), or a bonus, a commission or a special
 * payment paid `once` on `validFrom`. A quarterly, half-yearly or yearly
 * component is paid in the month of `validFrom` and every 3, 6 or 12 months
 * after it. Gross amounts; a component given as a `percent` of a month of base
 * pay (a holiday allowance of 50 %) carries the amount that percent makes on
 * the day it is due, kept current by the holder. Defined with its first reader, Payroll data. Read
 * like `compensation@1`: the person, HR with the pay right, the managers the
 * legal entity lets read pay and the apps HR names among those that read pay.
 */
export const payComponentContract: ContractDefinition = {
  label: { en: 'pay components', de: 'Vergütungsbestandteile', nb: 'lønnselementer', pl: 'składniki wynagrodzenia' },
  fields: {
    employment: { type: 'ref', ref: 'employment@1', required: true },
    kind: { type: 'enum', values: [...COMPONENT_KINDS], required: true },
    name: { type: 'string' },
    amount: { type: 'money', required: true },
    // Added within @1 (OPEN-200): when set, `amount` is this percent of a month of base pay on the day the component is due, kept current by the holder.
    percent: { type: 'number' },
    recurrence: { type: 'enum', values: [...RECURRENCES], required: true },
    validFrom: { type: 'date', required: true },
    validTo: { type: 'date' },
  },
  actions: {
    names,
    // Added within @1 (Compensation C5, 2026-12-10): optional for holders; a person runs it, never an app as itself.
    add: {
      description:
        'Adds a pay component to an employment, e.g. a one-time bonus or a target bonus agreed in a compensation review: `kind`, gross `amount`, `recurrence` (monthly, quarterly, half-yearly, yearly or once), from `validFrom` (for a one-time payment the day it is paid) until `validTo`. With `replaces`, a running component of the same employment ends the day before (a new target bonus for the next year). Only HR of the person with HR Core’s pay right, in an action they run; never an app acting as itself. `key` makes the call write once: the same key for the same employment answers the component it wrote, with `repeated: true`.',
      input: {
        type: 'object',
        properties: {
          employment: { type: 'string', ref: 'employment@1' },
          kind: { type: 'string', enum: [...COMPONENT_KINDS] },
          name: text(100),
          amount: money,
          recurrence: { type: 'string', enum: [...RECURRENCES] },
          validFrom: date,
          validTo: date,
          replaces: { type: 'string', ref: 'pay-component@1' },
          note: text(1000),
          key: { type: 'string', minLength: 1, maxLength: 200 },
        },
        required: ['employment', 'kind', 'amount', 'recurrence', 'validFrom', 'key'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'pay-component@1' }, repeated: { type: 'boolean' } }, required: ['id', 'repeated'] },
      target: 'employment',
      optional: true,
    },
  },
}

/**
 * A job of HR Core's catalog (Compensation C2, decided 2026-12-10): a job
 * title with its family and its level of a career track, which carries the
 * grade. Everyone in the workspace reads the catalog; no person's data. Bands,
 * the job evaluation and pay categories are Compensation's, keyed by job. A
 * job title without family or level is still a job, with those fields empty.
 * Defined with its first reader, Compensation.
 */
export const jobContract: ContractDefinition = {
  label: { en: 'jobs', de: 'Stellen', nb: 'stillinger', pl: 'stanowiska' },
  fields: {
    name: { type: 'string', required: true },
    family: { type: 'ref', ref: 'job-family@1' },
    level: { type: 'ref', ref: 'job-level@1' },
  },
  actions: {},
}

/** A job family of HR Core's catalog, e.g. Engineering or Sales (C2). Everyone in the workspace reads it. */
export const jobFamilyContract: ContractDefinition = {
  label: { en: 'job families', de: 'Jobfamilien', nb: 'stillingsfamilier', pl: 'rodziny stanowisk' },
  fields: { name: { type: 'string', required: true }, description: { type: 'text' } },
  actions: {},
}

/**
 * A level of a career track in HR Core's catalog (C2): the track's name
 * (e.g. Specialist), the level's name, its order in the track (1 first) and
 * its grade. Everyone in the workspace reads it.
 */
export const jobLevelContract: ContractDefinition = {
  label: { en: 'job levels', de: 'Stufen', nb: 'stillingsnivåer', pl: 'poziomy stanowisk' },
  fields: { track: { type: 'string', required: true }, name: { type: 'string', required: true }, rank: { type: 'number', required: true }, grade: { type: 'string' } },
  actions: {},
}

/**
 * The private details of a person that payroll needs (ADR 0007 §4, defined
 * with its first reader, Payroll data): birth name, name prefix (von) and
 * suffix (Freiherr), date and place of birth,
 * gender, nationality, the national identifier (PESEL for Poland), the
 * private address and a disability (degree 20–100, equal status by decision
 * of the employment agency, valid until). One record per person, named by
 * `employee`; first and last name and the title are on `employee@1`. Every
 * field is sensitive, the disability as health data: only the person and HR
 * with the personal-details right read them, so a reader reads them in an
 * action a person runs; an app reading as itself gets none. Every read is
 * logged. Countries and nationality are ISO codes, e.g. DE.
 */
export const personalDetailsContract: ContractDefinition = {
  label: { en: 'personal details', de: 'Persönliche Daten', nb: 'personopplysninger', pl: 'dane osobowe' },
  fields: {
    employee: { type: 'ref', ref: 'employee@1', required: true },
    birthName: { type: 'string' },
    // Added after the first release: the parts of a name DATEV keeps apart (OPEN-200).
    namePrefix: { type: 'string' },
    nameSuffix: { type: 'string' },
    dateOfBirth: { type: 'date' },
    birthPlace: { type: 'string' },
    birthCountry: { type: 'string' },
    gender: { type: 'enum', values: [...GENDERS] },
    nationality: { type: 'string' },
    nationalIdType: { type: 'enum', values: [...NATIONAL_ID_TYPES] },
    nationalId: { type: 'string' },
    street: { type: 'text' },
    postalCode: { type: 'string' },
    city: { type: 'string' },
    country: { type: 'string' },
    disabilityDegree: { type: 'number' },
    disabilityEqualStatus: { type: 'boolean' },
    disabilityValidUntil: { type: 'date' },
    disabilitySince: { type: 'date' },
    disabilityClassPl: { type: 'enum', values: [...PL_DISABILITY_CLASSES] },
  },
  actions: { names },
}

/**
 * A birthday colleagues may see (Q11): day and month (`MM-DD`), never the
 * year, of a person who agreed and still works here. Only the person turns
 * it on; HR Core removes it once they withdraw or leave. Defined with its
 * first reader, HR Analytics, which lists upcoming birthdays of the people
 * the reader may read.
 */
export const birthdayContract: ContractDefinition = {
  label: { en: 'birthdays', de: 'Geburtstage', nb: 'bursdager', pl: 'urodziny' },
  fields: { person: { type: 'person', required: true }, monthDay: { type: 'string', required: true } },
  actions: {},
}

/**
 * Headcount or full-time base pay by gender of one group, as HR Core counted
 * them on `day` (Q8, decision of 2026-12-01). No person's gender: a count
 * below `minimum`, and any count it could be worked out from, is empty.
 * `group` is `all` for the company, `none` for people without a value in
 * the grouping, else the record or value named in the grouping's field.
 * A `pay` row holds one currency: how many women and men were counted, the
 * mean and median of each and the gap in percent of men's; only whoever may
 * read every pay counted reads it. Defined with its first reader, HR
 * Analytics.
 */
export const genderFiguresContract: ContractDefinition = {
  label: { en: 'figures by gender', de: 'Kennzahlen nach Geschlecht', nb: 'tall etter kjønn', pl: 'dane według płci' },
  fields: {
    measure: { type: 'enum', values: [...GENDER_MEASURES], required: true },
    dimension: { type: 'enum', values: [...GENDER_DIMENSIONS], required: true },
    group: { type: 'string', required: true },
    team: { type: 'ref', ref: 'team@1' },
    location: { type: 'ref', ref: 'location@1' },
    legalEntity: { type: 'ref', ref: 'legal-entity@1' },
    relationship: { type: 'enum', values: [...RELATIONSHIPS] },
    day: { type: 'date', required: true },
    minimum: { type: 'number', required: true },
    headcount: { type: 'number' },
    female: { type: 'number' },
    male: { type: 'number' },
    diverse: { type: 'number' },
    notStated: { type: 'number' },
    currency: { type: 'string' },
    paidFemale: { type: 'number' },
    paidMale: { type: 'number' },
    meanFemale: { type: 'money' },
    medianFemale: { type: 'money' },
    meanMale: { type: 'money' },
    medianMale: { type: 'money' },
    meanGap: { type: 'number' },
    medianGap: { type: 'number' },
  },
  actions: { names },
}

/** An establishment (Betrieb) of a legal entity: a group of its locations, dated. A legal entity without establishments counts as one. */
export const establishmentContract: ContractDefinition = {
  label: { en: 'establishments', de: 'Betriebe', nb: 'virksomheter', pl: 'zakłady pracy' },
  fields: {
    name: { type: 'string', required: true },
    legalEntity: { type: 'ref', ref: 'legal-entity@1', required: true },
    validFrom: { type: 'date' },
    validTo: { type: 'date' },
  },
  actions: {},
}

/** A works council of an establishment, or of the legal entity as one, for its term; members are accounts, readable by every member. */
export const worksCouncilContract: ContractDefinition = {
  label: { en: 'works councils', de: 'Betriebsräte', nb: 'bedriftsutvalg', pl: 'rady pracowników' },
  fields: {
    legalEntity: { type: 'ref', ref: 'legal-entity@1', required: true },
    establishment: { type: 'ref', ref: 'establishment@1' },
    validFrom: { type: 'date', required: true },
    validTo: { type: 'date' },
    members: { type: 'people' },
  },
  actions: {},
}

export const CONTRACTS = {
  'employee@1': employeeContract,
  'employment@1': employmentContract,
  'legal-entity@1': legalEntityContract,
  'team@1': teamContract,
  'location@1': locationContract,
  'establishment@1': establishmentContract,
  'works-council@1': worksCouncilContract,
  'working-time@1': workingTimeContract,
  'org-assignment@1': orgAssignmentContract,
  'job@1': jobContract,
  'job-family@1': jobFamilyContract,
  'job-level@1': jobLevelContract,
  'compensation@1': compensationContract,
  'pay-component@1': payComponentContract,
  'personal-details@1': personalDetailsContract,
  'birthday@1': birthdayContract,
  'gender-figures@1': genderFiguresContract,
}
