import { describe, expect, it } from 'vitest'
import { EMPTY } from '../../src/item'
import { savedFillDestination } from '../src/matching'
import { website } from '../src/website'

describe('saved websites', () => {
  it('navigates only to valid web addresses and keeps the configured port', () => {
    expect(website('example.com/login')?.href).toBe('https://example.com/login')
    expect(website('http://localhost:4791/login')?.href).toBe('http://localhost:4791/login')
    expect(website('mailto:hello@example.com')).toBeNull()
    expect(website('https://user@example.com/')).toBeNull()
    expect(website('')).toBeNull()
  })

  it('uses the first eligible saved address and respects do-not-fill rules', () => {
    const item = {
      ...EMPTY, username: 'test', url: 'https://excluded.example', urlMatch: 'never' as const,
      urls: [{ label: 'Sign in', url: 'https://allowed.example/path' }],
    }
    expect(savedFillDestination(item)?.href).toBe('https://allowed.example/path')
    expect(savedFillDestination({ ...item, urls: [] })).toBeNull()
    expect(savedFillDestination({ ...item, kind: 'note' })).toBeNull()
  })
})
