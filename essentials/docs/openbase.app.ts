import { defineApp } from '@openbase/app-sdk'

// OpenDocs keeps no data of its own: the documents are Word files in the drive,
// with the person's rights on every file.
export default defineApp({
  name: 'OpenDocs',
  subtitle: 'Word documents in your drive',
  description: 'Write and edit Word documents (.docx) right in the drive, in a full word processor.',
  icon: 'document',
  color: 'blue',
  category: 'productivity',
  collections: {},
  opens: { formats: ['docx'], path: '/open/:file', create: '/new/:folder' },
  upstream: { repo: 'https://github.com/openooxml/betteroffice', tag: '@betteroffice/docx@0.6.1', license: 'Apache-2.0' },
  desktop: { name: 'OpenDocs' },
})
