import { test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { deleteRefusal, initials, previewLinkExpiry, told, validName, working } = plugin('./facts')

test('a preview link tells when it ends, and any other address does not', () => {
  const token = `h.${Buffer.from(JSON.stringify({ exp: 1_800_000_000 })).toString('base64url')}.s`
  expect(previewLinkExpiry(`https://shop.example/?openbase_preview=${token}`)).toBe(1_800_000_000_000)
  expect([previewLinkExpiry('https://shop.example/'), previewLinkExpiry('no address')]).toEqual([null, null])
})

test('a name needs something to read and hides nothing', () => {
  expect(['Stock', ' Stock 2 ', '…', 'a'.repeat(81), 'a\u202eb', 'a\nb'].map((name) => validName(name, 'Old'))).toEqual([true, true, false, false, false, false])
  expect(validName('Old ', 'Old')).toBe(false)
})

test('the build in progress is the one running, the one of this computer, or else the newest', () => {
  const [newest, older] = [{ status: 'ready', commit: 'aaaaaaaa' }, { status: 'ready', commit: 'bbbbbbbb' }]
  expect([newest, older].map((build) => working([newest, older], build, null))).toEqual([true, false])
  expect(working([newest, older], older, 'BBBBBBB')).toBe(true)
  expect(working([{ status: 'building', commit: '' }, newest], newest, null)).toBe(false)
})

test('an app without an icon shows the first letters of its name', () => {
  expect(['Leave planner', 'stock', '(new) Øl & Vin', ''].map(initials)).toEqual(['LP', 'S', 'ØV', '?'])
})

test('two reasons to keep an app are one sentence, an unknown one still says something', () => {
  expect(['admin', 'revision,retained', undefined].map(deleteRefusal)).toEqual(['app.delete.admin', 'app.delete.both', 'app.delete.blocked'])
})

test('versions without a description are counted, not listed', () => {
  expect(told([{ what: ['x'] }, { what: [] }])).toEqual({ said: [{ what: ['x'] }], unnamed: 1 })
})
