import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenVector',
  description: 'Draws logos, icons and illustrations with paths, shapes, gradients and type; opens SVG, AI, EPS and PDF artwork of the workspace.',
  subtitle: 'Vector graphics for your drive',
  icon: 'pen',
  color: 'orange',
  category: 'files',
  collections: {},
  opens: {
    formats: ['vector', 'image'],
    extensions: ['.vectorcraft', '.drawcraft', '.afdesign'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/vectorcraft',
    tag: 'v0.22.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenVector', program: true },
})
