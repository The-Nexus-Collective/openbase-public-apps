import type { ContractDefinition } from '@openbase/app-sdk'

export const chatChannelContract: ContractDefinition = {
  label: { en: 'chat channels', de: 'Chat-Kanäle', nb: 'chattekanaler', pl: 'kanały czatu' },
  fields: {
    name: { type: 'string', required: true },
    topic: { type: 'string' },
  },
  actions: {
    list: {
      description: 'Lists the channels the calling person is a member of, or the calling app was added to, as Slack conversations.list does. An app needs the channels:read scope.',
      apps: true,
      input: { type: 'object', properties: { limit: { type: 'number', integer: true, minimum: 1, maximum: 200 } } },
      output: {
        type: 'object',
        properties: {
          channels: {
            type: 'array',
            maxItems: 200,
            items: {
              type: 'object',
              properties: { id: { type: 'string', ref: 'chat-channel@1' }, name: { type: 'string', maxLength: 80 } },
              required: ['id', 'name'],
            },
          },
        },
        required: ['channels'],
      },
      hits: { list: 'channels', ref: 'id' },
    },
  },
}

export const chatMessageContract: ContractDefinition = {
  label: { en: 'chat messages', de: 'Chat-Nachrichten', nb: 'chattemeldinger', pl: 'wiadomości czatu' },
  fields: {
    text: { type: 'text' },
    author: { type: 'person' },
  },
  actions: {
    post: {
      description: 'Posts a message into a channel, or as a reply in a thread, as Slack chat.postMessage does. The text is Slack mrkdwn. A person posts where they may write in OpenTeams; an app needs the chat:write scope and to be added to the channel.',
      apps: true,
      input: {
        type: 'object',
        properties: {
          channel: { type: 'string', ref: 'chat-channel@1' },
          text: { type: 'string', minLength: 1, maxLength: 10000 },
          thread: { type: 'string', ref: 'chat-message@1' },
        },
        required: ['channel', 'text'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'chat-message@1' } }, required: ['id'] },
    },
    update: {
      description: 'Changes the text of a message the caller posted, as Slack chat.update does.',
      apps: true,
      target: 'message',
      input: {
        type: 'object',
        properties: { message: { type: 'string', ref: 'chat-message@1' }, text: { type: 'string', minLength: 1, maxLength: 10000 } },
        required: ['message', 'text'],
      },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'chat-message@1' } }, required: ['id'] },
    },
    delete: {
      description: 'Deletes a message the caller posted, or any message for a channel admin, as Slack chat.delete does.',
      apps: true,
      target: 'message',
      input: { type: 'object', properties: { message: { type: 'string', ref: 'chat-message@1' } }, required: ['message'] },
      output: { type: 'object', properties: { id: { type: 'string', ref: 'chat-message@1' } }, required: ['id'] },
    },
  },
}
