import { describe, expect, it } from 'vitest'
import { parseContents } from '../../src/item'
import { fits, matches, service, site, type ServiceKind } from '../src/matching'

const TABLE: Array<[string, ServiceKind, string, boolean]> = [
  ['https://example.com', 'domain', 'example.com', true],
  ['https://example.com', 'domain', 'login.example.com', true],
  ['https://login.example.com/path?q=1', 'domain', 'example.com', true],
  ['example.com', 'url', 'https://www.example.com/sign-in', true],
  ['EXAMPLE.com.', 'url', 'https://Example.COM', true],
  ['https://example.com:8443', 'url', 'https://example.com', true],
  ['https://example.com', 'domain', 'example.org', false],
  ['https://example.com', 'domain', 'example.com.evil.net', false],
  ['https://example.com', 'domain', 'notexample.com', false],
  ['https://shop.example.co.uk', 'url', 'https://www.example.co.uk/', true],
  ['https://example.co.uk', 'url', 'https://other.co.uk/', false],
  ['https://alice.github.io', 'url', 'https://bob.github.io/', false],
  ['https://alice.github.io/repo', 'url', 'https://alice.github.io/', true],
  ['http://example.com', 'url', 'http://example.com/login', true],
  ['http://example.com', 'url', 'https://example.com/login', false],
  ['http://example.com', 'domain', 'example.com', false],
  ['https://example.com', 'url', 'http://example.com/login', false],
  ['example.com', 'url', 'http://example.com/login', false],
  ['http://192.168.1.1', 'url', 'http://192.168.1.1/admin', true],
  ['http://192.168.1.1:8080', 'url', 'http://192.168.1.1/admin', false],
  ['http://192.168.1.1', 'url', 'http://192.168.1.10/', false],
  ['https://[::1]:3000', 'url', 'https://[::1]:3000/', true],
  ['http://localhost:3000', 'url', 'http://localhost:3000/', true],
  ['http://localhost:3000', 'url', 'http://localhost:4000/', false],
  ['https://nas.lan', 'url', 'https://printer.lan/', false],
  ['https://nas.lan', 'url', 'https://nas.lan/', true],
  ['https://bücher.example', 'url', 'https://xn--bcher-kva.example/', true],
  ['ftp://example.com', 'url', 'https://example.com/', false],
  ['mailto:ana@example.com', 'domain', 'example.com', false],
  ['', 'domain', 'example.com', false],
  ['https://example.com', 'domain', 'https://example.com', false],
  ['https://example.com', 'url', 'example.com', false],
  ['https://example.com', 'domain', '', false],
]

describe('matching, with the table of matching_tests.rs', () => {
  it.each(TABLE)('%s against %s %s', (item, kind, page, expected) => {
    const a = site(item)
    const b = service(kind, page)
    expect(!!a && !!b && matches(a, b)).toBe(expected)
  })

  it('any url of a login can match and notes never do', () => {
    const login = parseContents({
      title: 'Bank', kind: 'login', username: 'ana', password: 'pw', url: '', notes: '',
      urls: [{ label: 'Old', url: 'https://old-bank.com' }, { label: 'App', url: 'https://app.bank.com' }],
    })
    const page = (url: string) => [service('url', url)!]
    expect(fits(login, page('https://www.bank.com/'))).toBe(true)
    expect(fits(login, page('https://old-bank.com/'))).toBe(true)
    expect(fits(login, page('https://bank.org/'))).toBe(false)
    expect(fits({ ...login, kind: 'note' }, page('https://www.bank.com/'))).toBe(false)
  })

  it('a website fills on its domain, only on its host or never', () => {
    const login = parseContents({
      title: 'Bank', kind: 'login', username: 'ana', password: 'pw', url: 'https://login.bank.com', urlMatch: 'host', notes: '',
      urls: [{ label: 'Old', url: 'https://old-bank.com', match: 'never' }, { label: 'Shop', url: 'https://shop.com', match: 'domain' }],
    })
    const page = (url: string) => [service('url', url)!]
    expect(fits(login, page('https://login.bank.com/sign-in'))).toBe(true)
    expect(fits(login, page('https://www.bank.com/'))).toBe(false)
    expect(fits(login, page('https://old-bank.com/'))).toBe(false)
    expect(fits(login, page('https://www.shop.com/'))).toBe(true)
  })
})
