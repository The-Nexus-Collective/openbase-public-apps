import { expect, it } from 'vitest'
import { localizedPage, pageTexts, preferredLanguage } from '../shared/languages'
import { renderPage } from '../shared/render'
import { as, client, email, makeEvent, pageOf, reservationsOf, script, settle, visitor } from './helpers'
import { model } from './landing-model'

it('matches browser preferences in order and falls back to the original', () => {
  expect(preferredLanguage(['fr-CA', 'pl-PL', 'en'], ['de', 'pl', 'en'], 'de')).toBe('pl')
  expect(preferredLanguage(['no-NO'], ['nb', 'de'], 'de')).toBe('nb')
  expect(preferredLanguage(['it'], ['de', 'en'], 'de')).toBe('de')
})

it('only translates text, keeps repeated text consistent and escapes manual wording', () => {
  const page = model()
  page.doc.body = [{ t: 'a', a: { href: '#register', title: 'Book' }, k: [' Book '] }, { s: 'registration' }]
  page.doc.form.submit = 'Book'
  page.doc.form.questions = [{ id: 'attendance', label: 'Coming?', type: 'select', options: ['Yes', 'No'] }]
  const texts = pageTexts(page)
  expect(texts.filter(text => text === 'Book')).toHaveLength(1)
  expect(texts).not.toContain('#register')
  page.translations = texts.map(source => ({ source, de: source === 'Book' ? '<Buchen>' : 'DE ' + source }))
  const localized = localizedPage(page, 'de')
  const { html } = renderPage(localized, { mode: 'live', fileUrl: id => id })
  expect(html).toContain('href="#register" title="&lt;Buchen&gt;"> &lt;Buchen&gt; ')
  expect(html).toContain('value="Yes">DE Yes</option>')
  expect(html).not.toContain('<Buchen>')
  expect(page.doc.form.submit).toBe('Book')
  expect(localizedPage(page, 'pl')).toBe(page)
})

const translated = (texts: string[], title = texts[0]) => ({
  match: `"text":${JSON.stringify(title)}`,
  json: { items: texts.map((text, id) => ({ id, de: 'DE ' + text, pl: 'PL ' + text, nb: 'NB ' + text })).reverse() },
})

async function runTranslation(id: string) {
  await settle()
  await client.triggers.fire('translatePage', id)
  await settle()
  return (await client.collection('events').get(id))!
}

it('[S36] editTranslations keeps one guest list and sends the chosen language to the guest link', async () => {
  const event = await makeEvent({ title: 'Guest language check' })
  const original = await pageOf(event.slug)
  await script([translated(pageTexts(original))])
  const ready = await runTranslation(event.id)
  expect(ready.translationStatus).toBe('ready')
  expect(localizedPage(await pageOf(event.slug), 'de').event.title).toBe('DE ' + event.title)
  const correction = { event: event.id, version: ready.version, changes: [{ source: event.title, de: 'Sommerabend' }] }
  await client.action('editTranslations', correction)
  await expect(client.action('editTranslations', correction)).rejects.toMatchObject({ status: 409 })
  const german = localizedPage(await pageOf(event.slug), 'de')
  expect(german.event.title).toBe('Sommerabend')
  const booking = await visitor.action<{ token: string }>('reserve', {
    event: german.event.id, ticket: german.tickets[0]!.id, email: email(), name: 'Test', consent: true, locale: german.event.language,
  })
  expect(await visitor.action('lookup', { token: booking.token })).toMatchObject({
    reservation: { locale: 'de', ticket: 'DE Admission' }, event: { title: 'Sommerabend' },
  })
  await settle()
  expect(await reservationsOf(event.id)).toMatchObject([{ locale: 'de', mailState: 'sent' }])
})

it('[S37] masks the raw dictionary and rejects edits by visitors and ordinary members', async () => {
  const event = await makeEvent()
  const row = await client.collection('events').update(event.id, {
    translations: { from: 'en', rows: [{ source: 'Old', de: 'Alt' }] },
  })
  const correction = { event: event.id, version: row.version, changes: [{ source: event.title, de: 'Sommerabend' }] }
  await expect(as('employee').action('editTranslations', correction)).rejects.toMatchObject({ status: 403 })
  await expect(visitor.action('editTranslations', correction)).rejects.toMatchObject({ status: 401 })
  expect(await visitor.collection('events').get(event.id)).not.toHaveProperty('translations')
  expect((await pageOf(event.slug)).translations?.some(r => r.source === 'Old')).toBe(false)
})

it('backfills published events only, rejecting incomplete AI results and allowing a retry', async () => {
  const hidden = await makeEvent({ published: false })
  const event = await makeEvent({ title: 'Backfill language check' })
  await client.triggers.fire('backfillLanguages')
  await settle()
  expect(await client.triggers.runs({ trigger: 'backfillLanguages' })).toMatchObject([{ status: 'done', error: null }])
  expect((await client.collection('events').get(hidden.id))?.translationStatus).toBeFalsy()
  expect((await client.collection('events').get(event.id))?.translationStatus).toBe('queued')
  await script([translated(['only one'], event.title)])
  const failed = await runTranslation(event.id)
  expect(failed.translationStatus).toBe('failed')
  expect(localizedPage(await pageOf(event.slug), 'de').event.language).toBe('en')
  await client.action('editTranslations', { event: event.id, version: failed.version })
  await script([translated(pageTexts(await pageOf(event.slug)))])
  const ready = await runTranslation(event.id)
  expect(ready.translationStatus).toBe('ready')
})

it('keeps corrections across source edits and translates only the changed wording', async () => {
  const event = await makeEvent({ title: 'Source correction check' })
  await script([translated(pageTexts(await pageOf(event.slug)))])
  const ready = await runTranslation(event.id)
  await client.action('editTranslations', { event: event.id, version: ready.version, changes: [{ source: 'Admission', de: 'Einlass' }] })
  const other = await makeEvent({ title: 'Concurrent translation' })
  await script([translated(['New title']), translated(pageTexts(await pageOf(other.slug)))])
  await client.collection('events').update(event.id, { title: 'New title' })
  const stale = await pageOf(event.slug)
  expect(stale.translations?.some(r => r.source === event.title)).toBe(false)
  expect(localizedPage(stale, 'de').event.language).toBe('en')
  // A different event can become due on the shared runner between scripting and firing the edited event.
  expect((await runTranslation(other.id)).translationStatus).toBe('ready')
  await runTranslation(event.id)
  const german = localizedPage(await pageOf(event.slug), 'de')
  expect(german.event.title).toBe('DE New title')
  expect(german.tickets[0]?.name).toBe('Einlass')
})
