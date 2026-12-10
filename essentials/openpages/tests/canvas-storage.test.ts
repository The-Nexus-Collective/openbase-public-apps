import { describe, expect, it } from 'vitest'
import { keepStorageUsable } from '../src/canvas/storage'

describe('storage in the sandboxed canvas', () => {
  it('gives a frame without storage one held in memory, so toggles remember their state while the page is open', () => {
    const frame = {} as { localStorage: Storage }
    Object.defineProperty(frame, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException("Failed to read the 'localStorage' property from 'Window'", 'SecurityError')
      },
    })
    keepStorageUsable(frame)
    frame.localStorage.setItem('toggle-a', 'true')
    expect(frame.localStorage.getItem('toggle-a')).toBe('true')
    expect(frame.localStorage.getItem('toggle-b')).toBeNull()
  })

  it('leaves working storage alone', () => {
    const own = new Map<string, string>()
    const storage = { getItem: (k: string) => own.get(k) ?? null, setItem: (k: string, v: string) => void own.set(k, v) } as Storage
    const frame = { localStorage: storage }
    keepStorageUsable(frame)
    expect(frame.localStorage).toBe(storage)
  })
})
