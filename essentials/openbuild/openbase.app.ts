import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenBuild',
  description: 'Builds the apps of the workspace on your computer: describe what you need, a coding agent builds, tests and shows it, and you publish it in OpenBase.one.',
  subtitle: 'Build apps on your computer',
  icon: 'layout',
  color: 'purple',
  category: 'productivity',
  collections: {},
  upstream: {
    repo: 'https://github.com/anomalyco/opencode',
    tag: 'v2.4.4',
    license: 'MIT',
  },
  desktop: { name: 'OpenBuild', program: true, targets: ['macos-universal', 'windows-x64'] },
})
