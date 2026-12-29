import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const strings = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'desktop', 'plugin', 'locales', `${lang}.json`), 'utf8'))

const listing = (lang: string): { name: string; subtitle: string; description: string } =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'store', lang, 'listing.json'), 'utf8'))

describe('OpenBuild', () => {
  it('[S1] tells a member whom no admin allowed that an admin decides, in their language', () => {
    const en = strings('en')
    for (const lang of ['en', 'de', 'pl', 'no']) {
      const catalog = strings(lang)
      expect(Object.keys(catalog).sort(), lang).toEqual(Object.keys(en).sort())
      expect(catalog['voice.usage']?.trim(), lang).toBeTruthy()
      expect(catalog['build.members']?.trim(), lang).toBeTruthy()
      if (lang !== 'en') expect(catalog['build.members'], lang).not.toBe(en['build.members'])
    }
  })

  it('[S2] says on the store page what it does, who builds and that it installs with the launcher, in every language', () => {
    const launcher = { en: 'launcher', de: 'Launcher', pl: 'programem uruchamiającym', nb: 'starteren' }
    const admins = { en: 'Admins', de: 'Admins', pl: 'Administratorzy', nb: 'Administratorer' }
    for (const [lang, word] of Object.entries(launcher)) {
      const page = listing(lang)
      expect(page.description.length, lang).toBeLessThanOrEqual(500)
      expect(page.description, lang).toContain('OpenBase.one')
      expect(page.description, lang).toContain(word)
      expect(page.description, lang).toContain(admins[lang as keyof typeof admins])
      if (lang !== 'en') expect(page.description, lang).not.toBe(listing('en').description)
    }
  })
})
