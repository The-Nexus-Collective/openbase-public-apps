import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenEffects',
  description: 'Animates titles, motion graphics and visual effects on a timeline with keyframes, layers, masks and effects; exports video and Lottie.',
  subtitle: 'Motion graphics and effects',
  icon: 'layers',
  color: 'purple',
  category: 'files',
  collections: {},
  opens: {
    formats: ['video'],
    extensions: ['.ecproj', '.ectemplate'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/effectcraft',
    tag: 'v0.22.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenEffects', program: true },
})
