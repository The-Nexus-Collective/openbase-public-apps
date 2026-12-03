import { expect, it } from 'vitest'
import { website } from '../../src/website'

it('opens a saved bare site over HTTPS and preserves an explicitly saved HTTP origin', () => {
  expect(website('  login.example.com/sign-in  ')?.href).toBe('https://login.example.com/sign-in')
  expect(website('http://localhost:4791/login')?.href).toBe('http://localhost:4791/login')
  expect(website('localhost:4791/login')?.href).toBe('https://localhost:4791/login')
  expect(website('https://example.com:8443/path')?.href).toBe('https://example.com:8443/path')
  expect(website('mailto:hello@example.com')).toBeNull()
  expect(website('https://user@example.com/')).toBeNull()
  expect(website('')).toBeNull()
})
