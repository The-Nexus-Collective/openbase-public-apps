import { defineApp } from '@openbase/app-sdk'

export default defineApp({
  name: 'OpenFilm',
  description: 'Cuts videos of the workspace on a multitrack timeline with trimming, transitions, titles, colour and audio; exports MP4 and WebM.',
  subtitle: 'Video editing for your drive',
  icon: 'video',
  color: 'red',
  category: 'files',
  collections: {},
  opens: {
    formats: ['video'],
    extensions: ['.fcproj', '.edl', '.fcpxml', '.otio', '.aaf', '.omf'],
    path: '/open/:file',
    create: '/new/:folder',
  },
  upstream: {
    repo: 'https://github.com/storytold/filmcraft',
    tag: 'v0.18.0',
    license: 'MIT OR Apache-2.0',
  },
  desktop: { name: 'OpenFilm', program: true },
})
