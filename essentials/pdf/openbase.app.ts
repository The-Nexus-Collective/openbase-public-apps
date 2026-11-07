import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'PDF',
  description: 'Reads, annotates, arranges, fills in and signs the PDFs of the workspace, with PdfCraft.',
  subtitle: 'PDFs from your drive, with PdfCraft',
  icon: 'document',
  color: 'red',
  category: 'files',
  collections: {},
  opens: { formats: ['pdf'], path: '/open/:file' },
  upstream: {
    repo: 'https://github.com/storytold/pdfcraft',
    tag: 'v0.19.0',
    license: 'MIT OR Apache-2.0',
    web: { asset: 'pdfcraft-web-0.19.0.zip', sha256: '6cecea09db4d010f1ae18d4c3170db243c7adc653699ba2711f570d57fed6947' },
  },
  desktop: { name: 'OpenPDF', program: true },
})
