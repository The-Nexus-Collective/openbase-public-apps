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
    participantSession: {
      description: 'Returns the current session only for a workspace member in the live call who may request a transcript from an allowed app.',
      input: {
        type: 'object',
        properties: { meeting: { type: 'string', ref: 'meeting@1' } },
        required: ['meeting'],
      },
      output: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ready', 'busy', 'refused', 'none'] },
          session: { type: ['string', 'null'], maxLength: 64 },
        },
        required: ['status', 'session'],
      },
      target: 'meeting',
      optional: true,
    },
    capture: {
      description:
        'Starts or stops an audio-only transcript capture of the meeting’s current call without starting video. Callable by a host or co-host, or by an app the workspace admin allowed. An app can bind a start to a participant and session, both of which must still be live. An app may stop only a capture it started; a host stopping records an opt-out for the session so later app capture requests for that session are refused.',
      input: {
        type: 'object',
        properties: {
          meeting: {
            type: 'string',
            ref: 'meeting@1',
          },
          on: {
            type: 'boolean',
          },
          participant: { type: 'string', format: 'uuid' },
          session: { type: 'string', maxLength: 64 },
        },
        required: ['meeting', 'on'],
      },
      output: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['started', 'stopped', 'running', 'busy', 'refused', 'none'],
          },
          session: {
            type: ['string', 'null'],
            maxLength: 64,
          },
          capture: {
            type: ['string', 'null'],
            maxLength: 64,
          },
        },
        required: ['status', 'session', 'capture'],
      },
      target: 'meeting',
      apps: true,
      optional: true,
    },
    occurrence: {
      description:
        'Reads one captured call of a meeting with its participants, transcript status and paged speaker-labelled passages. Pick by capture, by session, or by at (the call live at that instant or ending within a minute before it); without any of them, returns the latest.',
      input: {
        type: 'object',
        properties: {
          meeting: {
            type: 'string',
            ref: 'meeting@1',
          },
          capture: {
            type: 'string',
            minLength: 1,
            maxLength: 64,
          },
          session: {
            type: 'string',
            minLength: 1,
            maxLength: 64,
          },
          at: {
            type: 'string',
            format: 'date-time',
          },
          from: {
            type: 'number',
            integer: true,
            minimum: 0,
          },
        },
        required: ['meeting'],
      },
      output: {
        type: 'object',
        properties: {
          session: {
            type: 'string',
            maxLength: 64,
          },
          capture: {
            type: ['string', 'null'],
            maxLength: 64,
          },
          status: {
            type: 'string',
            enum: ['live', 'ended'],
          },
          startedAt: {
            type: 'string',
            format: 'date-time',
          },
          endedAt: {
            type: ['string', 'null'],
            format: 'date-time',
          },
          participants: {
            type: 'array',
            maxItems: 500,
            items: {
              type: 'object',
              properties: {
                identity: {
                  type: 'string',
                  maxLength: 200,
                },
                kind: {
                  type: 'string',
                  enum: ['member', 'guest', 'phone'],
                },
                id: {
                  type: ['string', 'null'],
                  maxLength: 64,
                },
                name: {
                  type: 'string',
                  maxLength: 200,
                },
              },
              required: ['identity', 'kind', 'id', 'name'],
            },
          },
          transcript: {
            type: 'object',
            properties: {
              status: {
                type: 'string',
                enum: ['none', 'recording', 'processing', 'done', 'failed', 'skipped'],
              },
              reason: {
                type: 'string',
                enum: ['budget', 'residency'],
              },
              partial: {
                type: 'boolean',
              },
            },
            required: ['status', 'partial'],
          },
          passages: {
            type: 'array',
            maxItems: 1000,
            items: {
              type: 'object',
              properties: {
                start: {
                  type: 'number',
                  minimum: 0,
                },
                end: {
                  type: 'number',
                  minimum: 0,
                },
                speaker: {
                  type: 'object',
                  properties: {
                    identity: {
                      type: 'string',
                      maxLength: 200,
                    },
                    kind: {
                      type: 'string',
                      enum: ['member', 'guest', 'phone', 'media'],
                    },
                    id: {
                      type: ['string', 'null'],
                      maxLength: 64,
                    },
                    name: {
                      type: 'string',
                      maxLength: 200,
                    },
                  },
                  required: ['identity', 'kind', 'id', 'name'],
                },
                source: {
                  type: 'string',
                  enum: ['microphone', 'screen_share_audio'],
                },
                text: {
                  type: 'string',
                  maxLength: 5000,
                },
              },
              required: ['start', 'end', 'speaker', 'source', 'text'],
            },
          },
          next: {
            type: ['number', 'null'],
            integer: true,
            minimum: 0,
          },
        },
        required: ['session', 'capture', 'status', 'startedAt', 'endedAt', 'participants', 'transcript', 'passages', 'next'],
      },
      target: 'meeting',
      apps: true,
      optional: true,
    },
  },
  states: {
    idle: {},
    live: {},
  },
  events: {
    started: { when: 'enters live' },
    ended: { when: 'enters idle' },
  },
}
