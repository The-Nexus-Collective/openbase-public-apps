import type { ContractDefinition } from '@openbase/app-sdk'
import { CONTRACT_SOURCES, MAX_ATTRIBUTES, MAX_LANGUAGES, MAX_OBSERVERS, MAX_RECORDS, MAX_SOURCES, MAX_STEPS, MAX_SUMMARY } from './shared/rules'
import { ATTRIBUTE_TYPES, MAX_DECLARED_ATTRIBUTES, MAX_KINDS, MAX_NAMED_VALUES } from './shared/kinds'
import { LINE_FORMATS } from './shared/text'

/**
 * `approval@1`, which Approvals defines and holds (ADR 0009). A request
 * about one record of the calling app; the calling app asks as itself and
 * hears the result through the contract's events. A global name: Approvals
 * is published in the App Store.
 */

const person = { type: 'string', format: 'uuid' } as const
/** The caller's words by language tag, e.g. { "de": "Urlaub", "pl": "Urlop" }. */
const texts = (maxLength: number) => ({ type: 'object', properties: {}, additionalProperties: { type: 'string', minLength: 1, maxLength }, maxProperties: MAX_LANGUAGES }) as const

export const approvalContract: ContractDefinition = {
  label: { en: 'approvals', de: 'Freigaben', nb: 'godkjenninger', pl: 'zatwierdzenia' },
  fields: {
    subject: { type: 'person', required: true },
    requestedBy: { type: 'person' },
    kind: { type: 'string', required: true },
    target: { type: 'string' },
    title: { type: 'string', required: true },
    approvers: { type: 'people' },
    step: { type: 'number' },
    steps: { type: 'number' },
    decidedBy: { type: 'person' },
    decidedAt: { type: 'datetime' },
    note: { type: 'text' },
  },
  actions: {
    request: {
      description:
        'Asks for an approval about one record of the calling app, which calls as itself (a trigger or schedule as the app). `subject` is the person the record is about, `requestedBy` who asks; neither ever approves. `kind` is the caller’s word for what is approved (e.g. `absence`, `personal-data`), which picks the workspace’s policy; `target` the caller’s ref or path of its record. Each reader sees the request in their language: `titles` and a line’s `labels` give the caller’s words per language tag (`title` and `label` stay the fallback), `period` the days it is about, and a line’s `format` (`date` with a YYYY-MM-DD value, `number`) lets Approvals write the value as the reader does; with `period`, `title` names the request without its dates. `summary` lines show approvers what they decide; a `confidential` line only reaches requester, subject and those asked. `attributes` are numbers and words policy conditions compare (e.g. `days`, `amount`). `records` are refs of contract records whose person fields name approvers, e.g. the `employment@1` the request is about. `observers` are people who read the request without deciding, as the caller scopes them (e.g. the HR team covering the subject). `fallback` steps apply while the workspace has no policy for the app and kind; the `escalation` of a step names whom it escalates to, else the request’s `escalation`, the people the caller scopes for it (e.g. HR of the subject’s legal entity), else the approval admins. Asking again for the same `target` while a request is pending answers that request. Answers the request with its state and the people asked now.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          subject: person,
          requestedBy: person,
          kind: { type: 'string', minLength: 1, maxLength: 60 },
          target: { type: 'string', maxLength: 500 },
          title: { type: 'string', minLength: 1, maxLength: 200 },
          titles: texts(200),
          period: { type: 'object', properties: { from: { type: 'string', format: 'date' }, to: { type: 'string', format: 'date' } }, required: ['from'] },
          summary: {
            type: 'array',
            maxItems: MAX_SUMMARY,
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', minLength: 1, maxLength: 80 },
                value: { type: 'string', maxLength: 500 },
                confidential: { type: 'boolean' },
                labels: texts(80),
                format: { type: 'string', enum: [...LINE_FORMATS] },
              },
              required: ['label', 'value'],
            },
          },
          attributes: { type: 'object', properties: {}, additionalProperties: { type: ['number', 'string'], maxLength: 200 }, maxProperties: MAX_ATTRIBUTES },
          records: { type: 'array', maxItems: MAX_RECORDS, items: { type: 'string', maxLength: 200 } },
          observers: { type: 'array', maxItems: MAX_OBSERVERS, items: person },
          escalation: { type: 'array', maxItems: MAX_OBSERVERS, items: person },
          fallback: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_STEPS,
            items: {
              type: 'object',
              properties: {
                mode: { type: 'string', enum: ['all', 'any'] },
                sources: {
                  type: 'array',
                  minItems: 1,
                  maxItems: MAX_SOURCES,
                  items: { type: 'object', properties: { type: { type: 'string', enum: ['person', ...CONTRACT_SOURCES] }, person }, required: ['type'] },
                },
                // Whom the step escalates to, as the caller scopes it (e.g. HR of the subject's legal entity); without it, the approval admins.
                escalation: {
                  type: 'array',
                  minItems: 0,
                  maxItems: MAX_SOURCES,
                  items: { type: 'object', properties: { type: { type: 'string', enum: ['person', ...CONTRACT_SOURCES] }, person }, required: ['type'] },
                },
              },
              required: ['sources'],
            },
          },
        },
        required: ['subject', 'kind', 'title'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'approval@1' },
          state: { type: 'string', enum: ['pending', 'approved', 'rejected', 'withdrawn'] },
          approvers: { type: 'array', items: person, maxItems: 500 },
        },
        required: ['id', 'state'],
      },
    },
    describe: {
      description:
        'Names the kinds the calling app asks about and the attributes it sends with them, in every language it speaks, so approval admins choose them by name in a policy instead of typing the app’s words. The calling app calls as itself, e.g. before it asks; what it names replaces what it named before. `kinds` are the words `request` takes, each with its `names` per language tag; `attributes` are the keys of `attributes` with their names and whether each is a `number` (compared with equals, at least, above) or a `word` (equals), sent with the `kinds` it lists (all when left out); `values` name the words a word attribute takes. Answers how many kinds it named.',
      optional: true,
      apps: true,
      input: {
        type: 'object',
        properties: {
          kinds: { type: 'array', maxItems: MAX_KINDS, items: { type: 'object', properties: { kind: { type: 'string', minLength: 1, maxLength: 60 }, names: texts(80) }, required: ['kind', 'names'] } },
          attributes: {
            type: 'array',
            maxItems: MAX_DECLARED_ATTRIBUTES,
            items: {
              type: 'object',
              properties: { key: { type: 'string', minLength: 1, maxLength: 40 }, names: texts(80), type: { type: 'string', enum: [...ATTRIBUTE_TYPES] }, kinds: { type: 'array', maxItems: MAX_KINDS, items: { type: 'string', maxLength: 60 } } },
              required: ['key', 'names'],
            },
          },
          values: { type: 'array', maxItems: MAX_NAMED_VALUES, items: { type: 'object', properties: { attribute: { type: 'string', maxLength: 40 }, value: { type: 'string', minLength: 1, maxLength: 200 }, names: texts(80) }, required: ['attribute', 'value', 'names'] } },
        },
        required: ['kinds'],
      },
      output: { type: 'object', properties: { kinds: { type: 'number' } }, required: ['kinds'] },
    },
    withdraw: {
      description: 'Withdraws a pending request: by the calling app that asked, or by the person who asked. Those asked are told; a decided request stays as it was decided.',
      apps: true,
      input: {
        type: 'object',
        properties: { approval: { type: 'string', ref: 'approval@1' }, note: { type: 'string', maxLength: 1000 } },
        required: ['approval'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'approval@1' }, state: { type: 'string', enum: ['pending', 'approved', 'rejected', 'withdrawn'] } }, required: ['id', 'state'] },
      target: 'approval',
    },
  },
  states: { pending: {}, approved: { final: true }, rejected: { final: true }, withdrawn: { final: true } },
  events: {
    approved: { when: 'enters approved' },
    rejected: { when: 'enters rejected' },
    withdrawn: { when: 'enters withdrawn' },
    changed: {},
  },
}

export const CONTRACTS = { 'approval@1': approvalContract }
