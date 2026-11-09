import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenMaterial',
  description: 'Builds procedural PBR materials from a node graph with a live 3D preview; opens SBS packages and exports texture maps.',
  subtitle: 'Procedural materials',
  icon: 'circle',
  color: 'teal',
  category: 'files',
  collections: {},
  opens: {
    formats: [],
    extensions: ['.mcraft', '.sbs'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/materialcraft',
    tag: 'v0.2.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenMaterial', program: true },
})
