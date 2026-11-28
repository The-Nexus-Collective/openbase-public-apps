import type { ContractDefinition } from '@openbase/app-sdk'

export const knowledgeContract: ContractDefinition = {
  label: {
    en: 'knowledge pages',
    de: 'Wissensseiten',
    nb: 'kunnskapssider',
    pl: 'strony wiedzy',
  },
  fields: {
    title: {
      type: 'string',
      required: true,
    },
    summary: {
      type: 'text',
    },
    body: {
      type: 'text',
    },
    aliases: {
      type: 'list',
    },
    status: {
      type: 'string',
    },
    kind: {
      type: 'string',
    },
    parent: {
      type: 'ref',
    },
    visibility: {
      type: 'string',
    },
  },
  actions: {
    contribute: {
      description:
        'Hands in knowledge to be sorted onto pages. Without `explicit`, the holder may decline content that is empty, too short or carries secrets; `explicit` says a person asked for it to be kept. The same content from the same source is kept once. `private` keeps it on pages only the person reads, never on pages shared with others.',
      input: {
        type: 'object',
        properties: {
          source: {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: ['meeting', 'assistant_message', 'artifact', 'decision_record', 'manual_summary', 'manual_correction', 'document'],
              },
              ref: {
                type: 'string',
                minLength: 1,
                maxLength: 500,
              },
              conversation: {
                type: 'string',
                minLength: 1,
                maxLength: 200,
              },
              message: {
                type: 'string',
                minLength: 1,
                maxLength: 200,
              },
            },
            required: ['kind'],
          },
          title: {
            type: 'string',
            maxLength: 300,
          },
          content: {
            type: 'string',
            minLength: 1,
            maxLength: 50000,
          },
          provenance: {
            type: 'object',
            additionalProperties: {
              type: ['string', 'number', 'boolean', 'null'],
              maxLength: 1000,
            },
            maxProperties: 20,
          },
          explicit: {
            type: 'boolean',
          },
          private: {
            type: 'boolean',
          },
        },
        required: ['source', 'content'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'knowledge@1',
          },
        },
        required: ['id'],
      },
    },
    correct: {
      description:
        'Corrects what a page says: the correction is handed in like any knowledge and rewrites the page where it contradicts it. Name the page by its ref or its title, not both; the holder refuses either both or neither. `private` true keeps it to pages only the person reads, false to shared pages. `supersedes` quotes the claim it replaces, `sources` are http(s) addresses backing it.',
      input: {
        type: 'object',
        properties: {
          page: {
            type: 'string',
            ref: 'knowledge@1',
          },
          private: {
            type: 'boolean',
          },
          title: {
            type: 'string',
            minLength: 1,
            maxLength: 300,
          },
          correction: {
            type: 'string',
            minLength: 1,
            maxLength: 12000,
          },
          supersedes: {
            type: 'string',
            maxLength: 2000,
          },
          reason: {
            type: 'string',
            maxLength: 2000,
          },
          sources: {
            type: 'array',
            items: {
              type: 'string',
              format: 'uri',
              maxLength: 2000,
            },
            maxItems: 6,
          },
        },
        required: ['correction'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'knowledge@1',
          },
        },
        required: ['id'],
      },
      target: 'page',
    },
    retract: {
      description: 'Takes back a contribution: it no longer counts as a source, and every page it changed records the retraction in its history.',
      input: {
        type: 'object',
        properties: {
          contribution: {
            type: 'string',
            ref: 'knowledge@1',
          },
        },
        required: ['contribution'],
      },
      output: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            ref: 'knowledge@1',
          },
        },
        required: ['id'],
      },
      target: 'contribution',
    },
    search: {
      description:
        'Finds pages by what they say, as far as the calling person may read them, best first. `within` keeps the search to one page and the pages inside it. Each hit names the page, with its title, the passage that matched and the titles of the pages it sits in, outermost first.',
      input: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            minLength: 1,
            maxLength: 500,
          },
          limit: {
            type: 'number',
            integer: true,
            minimum: 1,
            maximum: 20,
          },
          within: {
            type: 'string',
            ref: 'knowledge@1',
          },
        },
        required: ['query'],
      },
      output: {
        type: 'object',
        properties: {
          hits: {
            type: 'array',
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                page: {
                  type: 'string',
                  ref: 'knowledge@1',
                },
                title: {
                  type: 'string',
                  maxLength: 300,
                },
                excerpt: {
                  type: 'string',
                  maxLength: 2000,
                },
                path: {
                  type: 'array',
                  maxItems: 40,
                  items: {
                    type: 'string',
                    maxLength: 300,
                  },
                },
              },
              required: ['page', 'title'],
            },
          },
        },
        required: ['hits'],
      },
      target: 'within',
      optional: true,
      hits: {
        list: 'hits',
        ref: 'page',
      },
    },
  },
}
