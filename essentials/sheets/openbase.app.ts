import { defineApp } from '@openbase/app-sdk'

// OpenSheets keeps no data of its own: the spreadsheets are Excel files in the
// drive, with the person's rights on every file.
export default defineApp({
  name: 'OpenSheets',
  subtitle: 'Excel spreadsheets in your drive',
  description: 'Calculate and edit Excel spreadsheets (.xlsx) right in the drive, in a full spreadsheet editor.',
  icon: 'sheet',
  color: 'green',
  category: 'productivity',
  collections: {},
  opens: { formats: ['xlsx'], path: '/open/:file', create: '/new/:folder' },
  upstream: { repo: 'https://github.com/openooxml/betteroffice', tag: '@betteroffice/xlsx@0.5.1', license: 'Apache-2.0' },
  desktop: { name: 'OpenSheets' },
})
