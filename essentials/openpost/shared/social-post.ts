import { defineContract } from '@openbase/app-sdk'

// The same definition lives in OpenPost, which holds it, and in every app that asks for it.
export const socialPostContract = defineContract({
  label: {
    en: 'social media posts',
    de: 'Social-Media-Beiträge',
    pl: 'posty w mediach społecznościowych',
    nb: 'innlegg i sosiale medier',
  },
  fields: {
    text: { type: 'text' },
    author: { type: 'person' },
  },
  actions: {
    draft: {
      description:
        'Writes a draft post for the calling person: the text only, no channels, nothing is planned or published. The same `sourceKey` always answers the same draft, so handing something over twice makes one post.',
      input: {
        type: 'object',
        properties: {
          text: { type: 'string', minLength: 1, maxLength: 50_000 },
          sourceKey: { type: 'string', minLength: 1, maxLength: 200 },
        },
        required: ['text', 'sourceKey'],
      },
      output: {
        type: 'object',
        properties: { id: { type: 'string', ref: 'social-post@1' } },
        required: ['id'],
      },
    },
  },
})
