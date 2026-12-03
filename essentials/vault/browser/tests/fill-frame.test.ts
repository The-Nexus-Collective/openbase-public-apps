// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { fillFrame } from '../src/fill-frame'

const install = (html: string) => {
  document.body.innerHTML = html
  vi.spyOn(HTMLInputElement.prototype, 'getClientRects').mockReturnValue([{ width: 10 }] as unknown as DOMRectList)
}
const field = (root: ParentNode, name: string) => root.querySelector<HTMLInputElement>('input[name="' + name + '"]')!.value
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

it('fills the marked sign-in form without changing an unrelated newsletter field', () => {
  install('<form><input name="newsletter" type="email" autocomplete="email"></form><form aria-label="Sign in"><input name="user" autocomplete="username"><input name="password" type="password" autocomplete="current-password"></form>')
  expect(fillFrame(location.origin, 'test-user', 'test-password')).toBe(2)
  expect(field(document, 'newsletter')).toBe('')
  expect(field(document, 'user')).toBe('test-user')
  expect(field(document, 'password')).toBe('test-password')
})

it('probes and fills an explicit username step in an open shadow root', () => {
  install('<div id="step"></div>')
  const root = document.querySelector('#step')!.attachShadow({ mode: 'open' })
  root.innerHTML = '<form aria-label="Sign in"><input name="user" autocomplete="username"></form>'
  root.querySelector('input')!.focus()
  expect(fillFrame(location.origin, 'test-user', 'test-password', 'probe')).toBe(1)
  expect(field(root, 'user')).toBe('')
  expect(fillFrame(location.origin, 'test-user', 'test-password', 'navigation')).toBe(1)
  expect(field(root, 'user')).toBe('test-user')
})

it('leaves a standard account creation form to the separate signup flow', () => {
  install('<form aria-label="Create account"><input name="user" autocomplete="username"><input name="secret" type="password" autocomplete="new-password"></form>')
  expect(fillFrame(location.origin, 'test-user', 'test-password', 'probe')).toBe(0)
  expect(field(document, 'secret')).toBe('')
})
