import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenPDF',
  description: 'Reads, annotates, arranges, fills in and signs the PDFs of the workspace.',
  subtitle: 'PDFs from your drive',
  icon: 'pen',
  color: 'red',
  category: 'files',
  collections: {},
  opens: { formats: ['pdf'], path: '/open/:file' },
  upstream: {
    repo: 'https://github.com/storytold/pdfcraft',
    tag: 'v0.19.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenPDF', program: true },
})
