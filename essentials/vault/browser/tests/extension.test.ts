import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { framesFor } from '../src/fill'
import { manifest } from '../src/manifest'
import { site } from '../src/matching'
import { duration, translator } from '../src/strings'

const LANGUAGES = ['en', 'de', 'pl', 'nb'] as const
const locales = new URL('../static/_locales/', import.meta.url)

describe('languages', () => {
  it('has the store name and description in every platform language', () => {
    expect(readdirSync(locales).sort()).toEqual([...LANGUAGES].sort())
    for (const language of LANGUAGES) {
      const messages = JSON.parse(readFileSync(new URL(`${language}/messages.json`, locales), 'utf8')) as Record<string, { message: string }>
      expect(Object.keys(messages).sort(), language).toEqual(['description', 'name', 'shortName'])
      for (const { message } of Object.values(messages)) expect(message.trim(), language).not.toBe('')
      expect(messages.description!.message.length, language).toBeLessThanOrEqual(132)
    }
  })

  it('has the store description in every platform language and a justification for every permission', () => {
    const store = new URL('../store/', import.meta.url)
    for (const language of LANGUAGES) {
      const text = readFileSync(new URL(`${language}.txt`, store), 'utf8')
      expect(text.length, language).toBeGreaterThan(500)
      expect(text.length, language).toBeLessThanOrEqual(16_000)
    }
    const practices = readFileSync(new URL('privacy-practices.md', store), 'utf8')
    const justified = [...practices.matchAll(/^### (.+)$/gm)].map((m) => m[1])
    expect(justified).toEqual([...(manifest('1.0.0').permissions ?? []), 'Host permissions', 'Remote code'])
  })

  it('speaks the person’s language, with Norwegian variants as Bokmål and English as the fallback', () => {
    expect(translator('de-DE').t('fill')).toBe('Ausfüllen')
    expect(translator('pl').t('unlock')).toBe('Odblokuj')
    expect(translator('no').t('fill')).toBe('Fyll ut')
    expect(translator('fr').t('fill')).toBe('Fill')
    expect(translator('nb').t('needsConnect', { workspace: 'Acme' })).toBe('Acme må kobles til på nytt.')
  })

  it('writes durations in the person’s language', () => {
    expect(duration(5 * 60, 'en')).toBe('5 minutes')
    expect(duration(3600, 'de')).toBe('1 Stunde')
    expect(duration(90, 'en')).toBe('90 seconds')
    expect(duration(60, 'pl')).toBe('1 minuta')
    expect(duration(60, 'pl', 'in')).toBe('1 minutę')
    expect(duration(60, 'pl', 'after')).toBe('1 minucie')
    expect(duration(300, 'pl', 'after')).toBe('5 minutach')
    expect(duration(3600, 'pl', 'after')).toBe('1 godzinie')
    expect(duration(30, 'pl', 'in')).toBe('30 sekund')
    expect(duration(300, 'nb', 'after')).toBe('5 minutter')
  })
})

describe('manifest', () => {
  it('asks for the permissions of M5 and talks only to OpenBase.one and its app runtime', () => {
    const m = manifest('1.0.0')
    expect(m.permissions).toEqual(['storage', 'idle', 'alarms', 'offscreen', 'identity', 'scripting', 'activeTab', 'clipboardWrite', 'clipboardRead', 'nativeMessaging'])
    expect(m.host_permissions).toEqual(['https://app.openbase.one/*', 'https://*.apps.openbase.one/*'])
    expect(m.key).toMatch(/^MIIBIjAN/)
    for (const icon of Object.values(m.icons ?? {})) expect(readFileSync(new URL(`../static/${icon}`, import.meta.url)).subarray(1, 4).toString()).toBe('PNG')
    expect(Object.keys(m.icons ?? {})).toContain('128')
    expect(m.content_scripts).toEqual([
      { matches: ['http://*/*', 'https://*/*'], js: ['content.js'], all_frames: true, run_at: 'document_start' },
      { matches: ['http://*/*', 'https://*/*'], js: ['page.js'], run_at: 'document_start', world: 'MAIN' },
    ])
    expect(m.web_accessible_resources).toEqual([{ resources: ['menu.html', 'offer.html', 'passkey.html'], matches: ['http://*/*', 'https://*/*'] }])
  })

  it('adds a local server for end-to-end builds', () => {
    expect(manifest('1.0.0', 'http://localhost:4791').host_permissions).toContain('http://localhost/*')
  })
})

describe('frames to fill', () => {
  it('fills only frames whose own origin belongs to the login', () => {
    const sites = [site('https://example.com/login')!]
    const frames = framesFor(
      [
        { documentId: 'top', url: 'https://www.example.com/sign-in' },
        { documentId: 'ads', url: 'https://ads.tracker.net/frame' },
        { documentId: 'plain', url: 'http://example.com/' },
        { documentId: 'blank', url: 'about:blank' },
      ],
      sites,
    )
    expect(frames).toEqual([{ documentId: 'top', url: 'https://www.example.com/sign-in', origin: 'https://www.example.com' }])
  })
})
