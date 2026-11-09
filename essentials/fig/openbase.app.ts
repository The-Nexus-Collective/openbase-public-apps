import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenFig',
  description: 'Designs interfaces, wireframes and clickable prototypes with frames, auto layout, components and styles; opens Figma and Sketch files.',
  subtitle: 'Interface design and prototypes',
  icon: 'layout',
  color: 'teal',
  category: 'files',
  collections: {},
  opens: {
    formats: ['design'],
    extensions: ['.figcraft'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/figcraft',
    tag: 'v0.16.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenFig', program: true },
})
