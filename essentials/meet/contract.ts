import type { ContractDefinition } from '@openbase/app-sdk'

export const meetingContract: ContractDefinition = {
  label: {
    en: 'video meetings',
    de: 'Videobesprechungen',
    nb: 'videomøter',
    pl: 'spotkania wideo',
  },
  fields: {
    title: {
      type: 'string',
      required: true,
    },
    start: {
      type: 'datetime',
    },
    end: {
      type: 'datetime',
    },
    host: {
      type: 'person',
    },
    joinUrl: {
      type: 'url',
    },
    guestUrl: {
      type: 'url',
    },
    calendar: {
      type: 'string',
    },
    event: {
      type: 'string',
    },
  },
  actions: {
    schedule: {
      description: 'Creates a meeting the calling person hosts, optionally for an appointment of a calendar, and returns where to join it. The holder refuses an end before the start.',
      input: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
          },
          start: {
            type: 'string',
            format: 'date-time',
          },
          end: {
            type: 'string',
            format: 'date-time',
          },
          calendar: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
          },
          event: {
            type: 'string',
            minLength: 1,
            maxLength: 500,
          },
        },
        required: ['title'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'meeting@1',
          },
          joinUrl: {
            type: 'string',
            format: 'uri',
            maxLength: 2000,
          },
          guestUrl: {
            type: ['string', 'null'],
            format: 'uri',
            maxLength: 2000,
          },
        },
        required: ['id', 'joinUrl'],
      },
    },
    reschedule: {
      description: 'Changes the title or the planned time of a meeting. The holder refuses a call that changes none of them, or an end before the start.',
      input: {
        type: 'object',
        properties: {
          meeting: {
            type: 'string',
            ref: 'meeting@1',
          },
          title: {
            type: 'string',
            minLength: 1,
            maxLength: 200,
          },
          start: {
            type: 'string',
            format: 'date-time',
          },
          end: {
            type: 'string',
            format: 'date-time',
          },
        },
        required: ['meeting'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'meeting@1',
          },
        },
        required: ['id'],
      },
      target: 'meeting',
    },
    cancel: {
      description: 'Ends the meeting and stops its links; the appointment stays with whoever keeps it.',
      input: {
        type: 'object',
        properties: {
          meeting: {
            type: 'string',
            ref: 'meeting@1',
          },
        },
        required: ['meeting'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'meeting@1',
          },
        },
        required: ['id'],
      },
      target: 'meeting',
    },
    join: {
      description:
        'Lets the calling person into a meeting when they may join, for a program that runs the call itself. `ready` names the record whose meeting room the call joins; `asking` and `waiting`: the holder asks its hosts or lets the person in shortly, the caller asks again; `declined`: a host said no. `ask` puts the request again.',
      input: {
        type: 'object',
        properties: {
          meeting: {
            type: 'string',
            ref: 'meeting@1',
          },
          ask: {
            type: 'boolean',
          },
        },
        required: ['meeting'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'meeting@1',
          },
          state: {
            type: 'string',
            enum: ['ready', 'asking', 'waiting', 'declined'],
          },
          collection: {
            type: 'string',
            minLength: 1,
            maxLength: 40,
          },
          record: {
            type: 'string',
            format: 'uuid',
          },
        },
        required: ['id', 'state'],
      },
      target: 'meeting',
      optional: true,
    },
  },
}
