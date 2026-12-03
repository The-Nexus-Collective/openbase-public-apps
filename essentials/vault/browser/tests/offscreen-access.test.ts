import { describe, expect, it } from 'vitest'
import { offscreenSender } from '../src/offscreen'

describe('offscreen helper authorization', () => {
  it('accepts only our extension’s background worker context', () => {
    const id = 'fixture-extension'
    const worker = 'chrome-extension://fixture-extension/background.js'
    expect(offscreenSender({ id, url: worker }, id, worker)).toBe(true)
    expect(offscreenSender({ id, url: 'chrome-extension://fixture-extension/popup.html' }, id, worker)).toBe(false)
    expect(offscreenSender({ id, documentId: 'fixture-document' }, id, worker)).toBe(false)
    expect(offscreenSender({ id, origin: 'https://example.test' }, id, worker)).toBe(false)
    expect(offscreenSender({ id }, id, worker)).toBe(true)
    expect(offscreenSender({ id: 'another-extension', url: worker }, id, worker)).toBe(false)
    expect(offscreenSender({ id, url: worker, tab: { id: 1 } }, id, worker)).toBe(false)
  })
})
