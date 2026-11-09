import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenTexture',
  description: 'Paints textures straight onto 3D models of the workspace with layers, smart materials and baking; exports PBR texture sets and GLB.',
  subtitle: 'Texture painting for 3D models',
  icon: 'brush',
  color: 'purple',
  category: 'files',
  collections: {},
  opens: {
    formats: ['model'],
    extensions: ['.tcraft'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/texturecraft',
    tag: 'v0.4.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenTexture', program: true },
})
