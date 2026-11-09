import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenCAD',
  description: 'Opens, measures and edits DWG and DXF drawings of the workspace: layers, blocks, dimensions, snapping and printing to PDF.',
  subtitle: 'DWG and DXF drawings',
  icon: 'grid',
  color: 'slate',
  category: 'files',
  collections: {},
  opens: {
    formats: ['cad'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/cadcraft',
    tag: 'v0.18.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenCAD', program: true },
})
