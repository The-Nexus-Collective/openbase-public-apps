import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { expect } from './expect.mjs'

const folder = new URL('../plugin/', import.meta.url)
const catalog = (language) => JSON.parse(readFileSync(new URL(`locales/${language}.json`, folder), 'utf8'))
const LANGUAGES = ['en', 'de', 'pl', 'no']
const holes = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((hole) => hole[1]).sort()

test('every language has every text, with the same places to fill', () => {
  const english = catalog('en')
  for (const language of LANGUAGES) {
    const own = catalog(language)
    expect(Object.keys(own).sort()).toEqual(Object.keys(english).sort())
    expect(Object.keys(own).filter((key) => !own[key] || String(holes(own[key])) !== String(holes(english[key])))).toEqual([])
  }
})

test('no screen asks for a text that is missing', () => {
  const english = catalog('en')
  const asked = readdirSync(folder)
    .filter((file) => file.endsWith('.js'))
    .flatMap((file) => [...readFileSync(new URL(file, folder), 'utf8').matchAll(/\bT\("([^"]+)"/g)].map((call) => call[1]))
  expect(asked.filter((key) => !(key in english))).toEqual([])
})
