import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenSound',
  description: 'Records, edits and mixes audio and MIDI of the workspace on tracks with instruments, effects and automation; exports WAV and MP3.',
  subtitle: 'Record, edit and mix audio',
  icon: 'mic',
  color: 'green',
  category: 'files',
  collections: {},
  opens: {
    formats: ['audio'],
    extensions: ['.scraft', '.scraftz', '.smf'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/soundcraft',
    tag: 'v0.18.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenSound', program: true },
})
