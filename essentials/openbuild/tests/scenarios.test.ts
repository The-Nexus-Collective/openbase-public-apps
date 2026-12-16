import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import de from '../desktop/plugin/i18n/de'
import en from '../desktop/plugin/i18n/en'
import no from '../desktop/plugin/i18n/no'
import pl from '../desktop/plugin/i18n/pl'

const catalogs = { en, de, pl, no }

const listing = (lang: string): { name: string; subtitle: string; description: string } =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'store', lang, 'listing.json'), 'utf8'))

describe('OpenBuild', () => {
  it('[S1] tells a member whom no admin allowed that an admin decides, in their language', () => {
    for (const [lang, catalog] of Object.entries(catalogs)) {
      expect(Object.keys(catalog).sort(), lang).toEqual(Object.keys(en).sort())
      expect(catalog['voice.usage'].trim(), lang).not.toBe('')
      expect(catalog['build.members'].trim(), lang).not.toBe('')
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
