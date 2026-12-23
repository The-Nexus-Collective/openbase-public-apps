import { describe, expect, it, vi } from 'vitest'
import { languageOf, textFor, titles, useT } from '../src/i18n'
import { isSystemEvent, SYSTEM_EVENTS, systemText } from '../shared/system'
import type { MessageRecord } from '../shared/teams'
import { toMessage } from '../src/teams'

const shell = vi.hoisted(() => ({ locale: undefined as string | undefined }))
vi.mock('@openbase/app-sdk/ui', () => ({ useShellContext: () => shell }))

const LANGUAGES = ['en', 'de', 'pl', 'nb'] as const

describe('i18n', () => {
  it.each([
    ['de-DE', 'de'],
    ['pl-PL', 'pl'],
    ['nb_NO', 'nb'],
    ['no', 'nb'],
    ['nn-NO', 'nb'],
    ['en-GB', 'en'],
    ['fr-FR', 'en'],
    ['', 'en'],
    [null, 'en'],
    [undefined, 'en'],
  ])('the locale %s shows the app in %s', (locale, language) => {
    expect(languageOf(locale)).toBe(language)
  })

  it('page titles carry every other language, Norwegian under each of its tags', () => {
    expect(titles('channel')).toEqual({ de: 'Kanal', pl: 'Kanał', nb: 'Kanal', no: 'Kanal', nn: 'Kanal' })
  })

  it.each([
    ['pl-PL', 'Odpowiedz w wątku', 'pl-PL'],
    ['no', 'Svar i tråd', 'no'],
    [undefined, 'Reply in thread', 'en-GB'],
  ])('a person reading %s sees %s and gets dates for %s', (locale, text, formatting) => {
    shell.locale = locale
    const { t, locale: used } = useT()
    expect(t('replyInThread')).toBe(text)
    expect(used).toBe(formatting)
  })
})

it('a webhook speaks under its integration name even on older messages with an installer', () => {
  const m: MessageRecord = { id: 'm', createdAt: '', updatedAt: '', version: 1, channel: 'c', kind: 'message', bot: 'CI', text: 'Build' }
  const opts = { saved: new Set<string>(), admin: false, locale: 'en', extras: null }
  const expected = { author: { name: 'CI' }, mine: false }
  expect(toMessage(m, 'p', textFor('en'), opts)).toMatchObject(expected)
  expect(toMessage({ ...m, author: 'p' }, 'p', textFor('en'), opts)).toMatchObject(expected)
})

describe('lines about a channel', () => {
  const who = '@[Anna](person:a1)'
  const whom = '@[Ben](person:b2)'

  it.each(LANGUAGES)('every event reads in %s with the people, names and topic it is about', (language) => {
    for (const kind of SYSTEM_EVENTS) {
      const line = systemText({ kind, who, whom, name: 'team-nord', topic: 'Q3 planning' }, language)
      expect(line.length).toBeGreaterThan(0)
      if (kind !== 'appJoined' && kind !== 'huddleEnded') expect(line).toContain(who)
      if (kind === 'added' || kind === 'removed' || kind === 'huddleEnded') expect(line).toContain(whom)
      if (kind === 'topic') expect(line).toContain('Q3 planning')
      if (kind === 'created' || kind === 'renamed') expect(line).toContain('#team-nord')
    }
  })

  const cara = '@[Cara](person:c3)'
  it.each([
    ['en', [whom], `${whom} was in the huddle for 12 min`],
    ['en', [who, whom, cara], `${who}, ${whom} and ${cara} were in the huddle for 12 min`],
    ['de', [whom], `${whom} war 12 Min. im Huddle`],
    ['de', [who, whom], `${who} und ${whom} waren 12 Min. im Huddle`],
    ['pl', [who, whom], `Huddle z: ${who} i ${whom} trwał 12 min`],
    ['nb', [who, whom], `${who} og ${whom} var i huddlen i 12 min`],
  ] as const)('a huddle that ended says in %s, as in Slack, who was in it and how long it lasted', (language, people, line) => {
    expect(systemText({ kind: 'huddleEnded', people: [...people], minutes: 12, session: 's1' }, language)).toBe(line)
  })

  it('a huddle line written before the list of people reads with its people as kept', () => {
    expect(systemText({ kind: 'huddleEnded', whom: `${whom}, ${who}`, minutes: 12 }, 'en')).toBe(`${whom}, ${who} were in the huddle for 12 min`)
    expect(systemText({ kind: 'huddleEnded', whom, minutes: 12 }, 'de')).toBe(`${whom} war 12 Min. im Huddle`)
  })

  it.each([
    ['en', 'The app “Build bot” joined'],
    ['de', 'Die App „Build bot“ ist beigetreten'],
    ['pl', 'Aplikacja „Build bot” dołącza'],
    ['nb', 'Appen «Build bot» ble med'],
  ] as const)('an app name is quoted the way %s quotes', (language, line) => {
    expect(systemText({ kind: 'appJoined', name: 'Build bot' }, language)).toBe(line)
  })

  it.each([
    ['pl-PL', { kind: 'left', who }, 'Anna left', `${who} opuszcza kanał`],
    ['nb-NO', { kind: 'appJoined', name: 'Build bot' }, 'The app “Build bot” joined', 'Appen «Build bot» ble med'],
    ['de-DE', undefined, 'Anna ist beigetreten', 'Anna ist beigetreten'],
    ['pl-PL', { kind: 'gone' }, 'Anna left', 'Anna left'],
  ])('a reader in %s sees a line about the channel in their language, or its stored text without a known event', (locale, event, text, shown) => {
    const m = { id: 'm1', createdAt: '2026-11-19T10:00:00Z', updatedAt: '2026-11-19T10:00:00Z', channel: 'c1', author: 'a1', kind: 'system', text, event } as MessageRecord
    const t = ((key: string) => key) as Parameters<typeof toMessage>[2]
    expect(toMessage(m, 'b2', t, { saved: new Set(), admin: false, locale, extras: null })).toMatchObject({ kind: 'system', id: 'm1', text: shown })
  })

  it('only a known event counts as one, so older lines show their stored text', () => {
    expect(isSystemEvent({ kind: 'topic', who })).toBe(true)
    expect(isSystemEvent({ kind: 'something-else' })).toBe(false)
    expect(isSystemEvent(null)).toBe(false)
    expect(isSystemEvent('topic')).toBe(false)
  })
})

describe('filling in a text', () => {
  it('puts names in as they are written, once', () => {
    expect(textFor('en')('importWrote', { count: 3, where: '#dev $& {count}' })).toBe('3 messages in #dev $& {count}')
  })

  it('leaves a name that was not given as it is written', () => {
    expect(textFor('en')('importWrote', { count: 3 })).toBe('3 messages in {where}')
  })
})
