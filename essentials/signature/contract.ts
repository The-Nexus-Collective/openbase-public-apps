import type { ContractDefinition } from '@openbase/app-sdk'
import { LEVELS } from './shared/types'

/**
 * The contract OpenSignature defines and holds (ADR 0015): other apps send
 * documents to sign from a template with their own values, as the person who
 * sends them, and follow how signing goes. A workspace may hold it with
 * another signing app instead; the calling apps stay the same. Once the last
 * signer signed, `signed` carries the sealed PDF as a `document`: a reader gets
 * a grant for themself and opens it with `ctx.files.openDocument`.
 */

const text = (maxLength: number) => ({ type: 'string', maxLength }) as const
const id = { type: 'string', format: 'uuid' } as const
const request = { type: 'string', ref: 'signature-request@1' } as const

export const signatureRequestContract: ContractDefinition = {
  label: { en: 'signature requests', de: 'Signaturanfragen', nb: 'signaturforespørsler', pl: 'prośby o podpis' },
  fields: {
    title: { type: 'string', required: true },
    message: { type: 'text' },
    owner: { type: 'person' },
    order: { type: 'enum', values: ['sequential', 'parallel'] },
    reference: { type: 'string' },
    signerCount: { type: 'number' },
    signedCount: { type: 'number' },
    waitingFor: { type: 'list' },
    sentAt: { type: 'datetime' },
    expiresAt: { type: 'datetime' },
    completedAt: { type: 'datetime' },
    endedAt: { type: 'datetime' },
    reason: { type: 'string' },
    signed: { type: 'document' },
  },
  actions: {
    templates: {
      description:
        'The templates the calling person may use: their own, those shared with them and those offered to every member. Each names its roles in signing order and its value keys (`employee.firstName`), and whether a key needs a value.',
      input: { type: 'object', properties: {} },
      output: {
        type: 'object',
        properties: {
          templates: {
            type: 'array',
            maxItems: 500,
            items: {
              type: 'object',
              properties: {
                id,
                title: text(200),
                language: text(10),
                order: { type: 'string', enum: ['sequential', 'parallel'] },
                roles: { type: 'array', maxItems: 50, items: text(80) },
                values: {
                  type: 'array',
                  maxItems: 500,
                  items: { type: 'object', properties: { key: text(120), required: { type: 'boolean' }, label: { type: ['string', 'null'], maxLength: 120 } }, required: ['key', 'required'] },
                },
              },
              required: ['id', 'title', 'roles', 'values'],
            },
          },
        },
        required: ['templates'],
      },
    },
    request: {
      description:
        'Sends a document to sign from a template, as the calling person: `values` fill the template’s value fields by key (text, written into the PDF), `signers` name one signer per role of the template, a member (`person`) or someone outside (`name` and `address`). `reference` is the caller’s own id, to match the request’s events. The holder refuses a `level` it cannot give, a template the person may not use, and a missing value for a required key. Answers the request.',
      input: {
        type: 'object',
        properties: {
          template: id,
          values: { type: 'object', additionalProperties: text(500), maxProperties: 200 },
          signers: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: { type: 'object', properties: { role: text(80), person: id, name: text(120), address: text(254) }, required: ['role'] },
          },
          title: text(200),
          message: text(2_000),
          level: { type: 'string', enum: [...LEVELS] },
          expiresAt: { type: 'string', format: 'date-time' },
          reference: text(200),
        },
        required: ['template', 'signers'],
      },
      output: { type: 'object', properties: { id: request }, required: ['id'] },
    },
    preview: {
      optional: true,
      description:
        'The document a template becomes with these values, to look at before sending, as the calling person: `template` and `values` make a preview, `preview` asks again for one made before. `status` is `ready` with `file` (the filled PDF as a document), `converting` while a Word template is turned into its PDF (ask again in a few seconds), or `failed`. Missing values stay empty; nothing is sent and nobody is told. The holder deletes a preview after an hour.',
      input: {
        type: 'object',
        properties: {
          template: id,
          values: { type: 'object', additionalProperties: text(500), maxProperties: 200 },
          preview: id,
        },
      },
      output: {
        type: 'object',
        properties: { preview: id, status: { type: 'string', enum: ['ready', 'converting', 'failed'] }, file: { type: 'string', format: 'document' } },
        required: ['preview', 'status'],
      },
      rules: [{ rule: 'exactlyOne', fields: ['template', 'preview'] }],
    },
    cancel: {
      description: 'Withdraws a request that is still out for signing, as the person who sent it; signers who were asked get a mail that they no longer need to sign.',
      input: { type: 'object', properties: { request, reason: text(500) }, required: ['request'] },
      output: { type: 'object', properties: { id: request }, required: ['id'] },
      target: 'request',
    },
  },
  states: { sent: {}, completed: { final: true }, declined: { final: true }, cancelled: { final: true }, expired: { final: true } },
  events: {
    completed: { when: 'enters completed' },
    declined: { when: 'enters declined' },
    cancelled: { when: 'enters cancelled' },
    expired: { when: 'enters expired' },
  },
}

export const CONTRACTS = { 'signature-request@1': signatureRequestContract }
