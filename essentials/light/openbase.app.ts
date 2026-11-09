import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenLight',
  description: 'Develops raw photos and pictures of the workspace: exposure, colour, tone curves, crop and presets, without touching the original.',
  subtitle: 'Develop your photos',
  icon: 'crop',
  color: 'amber',
  category: 'files',
  collections: {},
  opens: {
    formats: ['image'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/lightcraft',
    tag: 'v0.19.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenLight', program: true },
})
