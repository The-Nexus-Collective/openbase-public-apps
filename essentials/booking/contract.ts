import type { ContractDefinition } from '@openbase/app-sdk'

/**
 * Public booking as a shared contract. Websites and other apps ask for
 * `booking@1` and call `slots` / `book` (mapped to Booking's contract actions).
 * Records of bookable event types stay in Booking; visitors only see what
 * `visitors:active` opens.
 */
export const bookingContract: ContractDefinition = {
  label: {
    en: 'bookable times',
    de: 'buchbare Zeiten',
    nb: 'bookbare tider',
    pl: 'terminy do rezerwacji',
  },
  fields: {
    title: { type: 'string', required: true },
    slug: { type: 'string', required: true },
    description: { type: 'string' },
    duration: { type: 'number', required: true },
    location: { type: 'enum', values: ['video', 'phone', 'place'], required: true },
  },
  actions: {
    intakePage: {
      optional: true,
      description: 'Reads one page of visitor context for a signed-in host’s own event type.',
      input: {
        type: 'object',
        properties: {
          eventType: { type: 'string', format: 'uuid' },
          offset: { type: 'number', integer: true, minimum: 0 },
          size: { type: 'number', integer: true, minimum: 1, maximum: 80 },
        },
        required: ['eventType', 'offset'],
      },
      output: {
        type: 'object',
        properties: {
          items: {
            type: 'array', maxItems: 80,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' }, status: { type: 'string', enum: ['confirmed', 'cancelled'] },
                start: { type: 'string', format: 'date-time' }, end: { type: 'string', format: 'date-time' },
                createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' },
                email: { type: 'string', maxLength: 254 }, name: { type: 'string', maxLength: 160 },
                language: { type: 'string', maxLength: 20 }, intake: { type: 'string', maxLength: 3000 },
              },
              required: ['id', 'status', 'start', 'end', 'createdAt', 'updatedAt', 'email', 'name', 'language', 'intake'],
            },
          },
          next: { type: ['number', 'null'], integer: true, minimum: 0 },
        },
        required: ['items', 'next'],
      },
    },
    slots: {
      description: 'Returns free start times for a host handle and event-type slug in a range.',
      input: {
        type: 'object',
        properties: {
          handle: { type: 'string', minLength: 1, maxLength: 40 },
          slug: { type: 'string', minLength: 1, maxLength: 60 },
          from: { type: 'string', format: 'date-time' },
          to: { type: 'string', format: 'date-time' },
          token: { type: 'string', maxLength: 80 },
        },
        required: ['handle', 'slug', 'from', 'to'],
      },
      output: {
        type: 'object',
        properties: {
          slots: {
            type: 'array',
            items: { type: 'string', format: 'date-time' },
          },
        },
        required: ['slots'],
      },
    },
    book: {
      description: 'Books a free slot for a guest and puts the event on the host calendar.',
      input: {
        type: 'object',
        properties: {
          handle: { type: 'string', minLength: 1, maxLength: 40 },
          slug: { type: 'string', minLength: 1, maxLength: 60 },
          start: { type: 'string', format: 'date-time' },
          name: { type: 'string', minLength: 1, maxLength: 160 },
          email: { type: 'string', minLength: 3, maxLength: 254 },
          message: { type: 'string', maxLength: 2000 },
          phone: { type: 'string', maxLength: 40 },
          timeZone: { type: 'string', minLength: 1, maxLength: 80 },
          locale: { type: 'string', maxLength: 20 },
          requestId: { type: 'string', minLength: 16, maxLength: 80 },
        },
        required: ['handle', 'slug', 'start', 'name', 'email', 'timeZone', 'requestId'],
      },
      output: {
        type: 'object',
        properties: {
          id: { type: 'string', ref: 'booking@1' },
          manageUrl: { type: 'string', format: 'uri', maxLength: 2000 },
        },
        required: ['id'],
      },
    },
  },
}
