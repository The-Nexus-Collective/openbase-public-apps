import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenPhoto',
  description: 'Edits photos and images of the workspace with layers, masks, adjustments and brushes; reads PSD, Krita, GIMP and raw files.',
  subtitle: 'Image editing for your drive',
  icon: 'image',
  color: 'blue',
  category: 'files',
  collections: {},
  opens: {
    formats: ['image'],
    extensions: ['.pcraft', '.pdn', '.afphoto'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/photocraft',
    tag: 'v0.21.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenPhoto', program: true },
})
