import { defineApp } from '@openbase/app-sdk'

// OpenSlides keeps no data of its own: the presentations are PowerPoint files in
// the drive, with the person's rights on every file.
export default defineApp({
  name: 'OpenSlides',
  subtitle: 'PowerPoint presentations in your drive',
  description: 'Build and edit PowerPoint presentations (.pptx) right in the drive, in a full slide editor.',
  icon: 'presentation',
  color: 'orange',
  category: 'productivity',
  collections: {},
  opens: { formats: ['pptx'], path: '/open/:file', create: '/new/:folder' },
  upstream: { repo: 'https://github.com/openooxml/betteroffice', tag: '@betteroffice/pptx@0.5.1', license: 'Apache-2.0' },
  desktop: { name: 'OpenSlides' },
})
