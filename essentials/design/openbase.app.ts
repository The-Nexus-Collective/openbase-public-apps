import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenDesign',
  description: 'Lays out brochures, flyers, magazines and books with master pages, text frames, styles and images; opens IDML and exports PDF.',
  subtitle: 'Page layout and publishing',
  icon: 'type',
  color: 'pink',
  category: 'files',
  collections: {},
  opens: {
    formats: ['design'],
    extensions: ['.designcraft', '.indd', '.indt'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/designcraft',
    tag: 'v0.18.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenDesign', program: true },
})
