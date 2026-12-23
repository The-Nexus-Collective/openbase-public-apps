import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import {
  DICTATION_STYLES,
  MAX_CUE_LENGTH,
  MAX_SNIPPET_TEXT_LENGTH,
  MAX_SOUNDS_LIKE_LENGTH,
  MAX_WORD_LENGTH,
  POLISH_MODEL,
} from './shared/dictation'

export const myWords = defineCollection({
  label: 'My words',
  titles: { de: 'Meine Wörter', pl: 'Moje słowa', nb: 'Mine ord' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'wordKey']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    word: f.string({ required: true, maxLength: MAX_WORD_LENGTH, label: 'Word' }),
    wordKey: f.string({ required: true, maxLength: MAX_WORD_LENGTH * 2, label: 'Normalized word key' }),
    soundsLike: f.string({ maxLength: MAX_SOUNDS_LIKE_LENGTH, label: 'Sounds like' }),
  },
})

export const teamWords = defineCollection({
  label: 'Team words',
  titles: { de: 'Team-Wörter', pl: 'Słowa zespołu', nb: 'Teamord' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members'], write: ['role:editor', 'admin'] },
  unique: [['wordKey']],
  fields: {
    word: f.string({ required: true, maxLength: MAX_WORD_LENGTH, label: 'Word' }),
    wordKey: f.string({ required: true, maxLength: MAX_WORD_LENGTH * 2, label: 'Normalized word key' }),
    soundsLike: f.string({ maxLength: MAX_SOUNDS_LIKE_LENGTH, label: 'Sounds like' }),
  },
})

export const mySnippets = defineCollection({
  label: 'My snippets',
  titles: { de: 'Meine Textbausteine', pl: 'Moje skróty', nb: 'Mine tekstsnutter' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person', 'cueKey']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    cue: f.string({ required: true, maxLength: MAX_CUE_LENGTH, label: 'Cue' }),
    cueKey: f.string({ required: true, maxLength: MAX_CUE_LENGTH * 2, label: 'Normalized cue key' }),
    text: f.text({ required: true, maxLength: MAX_SNIPPET_TEXT_LENGTH, label: 'Text' }),
  },
})

export const teamSnippets = defineCollection({
  label: 'Team snippets',
  titles: { de: 'Team-Textbausteine', pl: 'Skróty zespołu', nb: 'Teamtekstsnutter' },
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members'], write: ['role:editor', 'admin'] },
  unique: [['cueKey']],
  fields: {
    cue: f.string({ required: true, maxLength: MAX_CUE_LENGTH, label: 'Cue' }),
    cueKey: f.string({ required: true, maxLength: MAX_CUE_LENGTH * 2, label: 'Normalized cue key' }),
    text: f.text({ required: true, maxLength: MAX_SNIPPET_TEXT_LENGTH, label: 'Text' }),
  },
})

export const prefs = defineCollection({
  label: 'Dictation preferences',
  titles: { de: 'Diktiereinstellungen', pl: 'Ustawienia dyktowania', nb: 'Dikteringsinnstillinger' },
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner'], write: ['owner'] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    cleanup: f.boolean({ required: true, label: 'Clean-up enabled' }),
    style: f.enum(DICTATION_STYLES, { required: true, label: 'Clean-up style' }),
  },
})

export default defineApp({
  name: 'OpenDictate',
  subtitle: 'Speak into any program on your computer',
  description:
    'Dictate into any program on your computer: speech is transcribed, cleaned up without filler words, and spelled with your personal and team vocabulary.',
  icon: 'mic',
  color: 'teal',
  category: 'productivity',
  services: ['ai'],
  models: [POLISH_MODEL],
  roles: {
    editor: {
      label: 'Dictionary editor',
      titles: {
        de: 'Wörterbuch-Bearbeiter',
        pl: 'Edytor słownika',
        nb: 'Ordbokredaktør',
      },
      description: 'Adds, edits and removes shared team words and snippets.',
      descriptions: {
        de: 'Fügt gemeinsame Team-Wörter und Textbausteine hinzu, bearbeitet und entfernt sie.',
        pl: 'Dodaje, edytuje i usuwa wspólne słowa i skróty zespołu.',
        nb: 'Legger til, redigerer og fjerner delte teamord og tekstsnutter.',
      },
      default: 'admin',
    },
  },
  collections: { myWords, teamWords, mySnippets, teamSnippets, prefs },
  upstream: {
    repo: 'https://github.com/cjpais/Handy',
    tag: 'v0.10.3',
    license: 'MIT',
  },
  desktop: { name: 'OpenDictate', program: true },
})
