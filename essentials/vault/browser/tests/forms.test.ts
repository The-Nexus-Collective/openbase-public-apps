import { readdirSync, readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { capture, classify, fillCode, fillLogin, fillNew, hasCredentialFields } from '../src/forms'

const dir = new URL('../fixtures/forms/', import.meta.url)
const pages = readdirSync(dir).filter((f) => f.endsWith('.html'))

function load(name: string): Document {
  const { window } = new JSDOM(readFileSync(new URL(name, dir), 'utf8'))
  window.HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
    return (this.style.display === 'none' ? [] : [new window.DOMRect(0, 0, 10, 10)]) as unknown as DOMRectList
  }
  return window.document
}

const input = (doc: Document, id: string) => doc.getElementById(id) as HTMLInputElement

describe('form fixtures', () => {
  it.each(pages)('%s: every input is classified as marked', (page) => {
    const doc = load(page)
    const inputs = [...doc.querySelectorAll<HTMLInputElement>('input[data-expect]')]
    expect(inputs.length).toBeGreaterThan(0)
    for (const el of inputs) expect([el.name || el.id, classify(el) ?? 'none']).toEqual([el.name || el.id, el.dataset.expect])
  })

  it.each([['preset', 'login'], ['login-register', 'login'], ['registerAccount', 'new']] as const)(
    'reads %s as a whole form hint',
    (hint, kind) => {
      const doc = load('login.html')
      const field = input(doc, 'pass')
      field.removeAttribute('autocomplete')
      field.form!.removeAttribute('action')
      field.form!.className = hint
      expect(classify(field)).toBe(kind)
    },
  )

  it('an input hidden from view is never a field', () => {
    const doc = load('login.html')
    input(doc, 'pass').style.display = 'none'
    expect(classify(input(doc, 'pass'))).toBeNull()
  })
})

describe('capture', () => {
  it('takes the username and the password of a sign-in form', () => {
    const doc = load('login.html')
    input(doc, 'user').value = ' ana@example.com '
    input(doc, 'pass').value = 'secret'
    expect(capture(doc.getElementById('form')!)).toEqual({ username: 'ana@example.com', password: 'secret' })
  })

  it('takes the new password, not the current one, from a change-password form', () => {
    const doc = load('change-password.html')
    input(doc, 'current').value = 'old'
    input(doc, 'pass').value = 'new-one'
    input(doc, 'confirm').value = 'new-one'
    expect(capture(doc.getElementById('form')!)).toEqual({ username: '', password: 'new-one' })
  })

  it('uses the revealed password control without treating other text fields as passwords', () => {
    const doc = load('login.html')
    const form = doc.getElementById('form')!
    const password = input(doc, 'pass')
    input(doc, 'user').value = 'synthetic@example.com'
    password.type = 'text'
    password.value = 'synthetic visible password'
    expect(capture(form)).toBeNull()
    expect(capture(form, (input) => input === password)).toEqual({
      username: 'synthetic@example.com', password: 'synthetic visible password',
    })
  })

  it('excludes marked payment controls when identifying a real login in the same form', () => {
    const doc = load('login.html')
    const form = doc.getElementById('form')!
    const name = doc.createElement('input')
    name.setAttribute('autocomplete', 'cc-name')
    name.value = 'Synthetic Cardholder'
    const code = doc.createElement('input')
    code.type = 'password'
    code.setAttribute('autocomplete', 'cc-csc')
    code.value = 'synthetic payment value'
    form.prepend(name, code)
    input(doc, 'user').value = 'synthetic@example.com'
    input(doc, 'pass').value = 'synthetic login password'
    expect(capture(form)).toEqual({ username: 'synthetic@example.com', password: 'synthetic login password' })
  })

  it('does not count a labeled card code as a credential', () => {
    const doc = load('login.html')
    const form = doc.getElementById('form')!
    form.replaceChildren()
    form.setAttribute('action', '/checkout')
    const code = doc.createElement('input')
    code.type = 'password'
    code.setAttribute('aria-label', 'Security code')
    form.append(code)
    expect(hasCredentialFields(form)).toBe(false)
  })

  it('has nothing to offer when no password was typed', () => {
    const doc = load('login.html')
    input(doc, 'user').value = 'ana'
    expect(capture(doc.getElementById('form')!)).toBeNull()
  })
})

describe('filling', () => {
  it('fills a complete one-time code across its labeled boxes in DOM order', () => {
    const doc = load('split-otp.html')
    const fields = [...doc.querySelectorAll<HTMLInputElement>('fieldset input')]
    expect(fillCode(fields[3]!, '123456')).toBe(6)
    expect(fields.map(({ value }) => value)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(input(doc, 'reference').value).toBe('')
    expect(fillCode(fields[0]!, '12345')).toBe(0)
    expect(fields.map(({ value }) => value)).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('fills the username and the current password of a sign-in form', () => {
    const doc = load('login-bare.html')
    const seen: string[] = []
    doc.addEventListener('input', (e) => seen.push((e.target as HTMLInputElement).id), true)
    expect(fillLogin(doc.getElementById('form')!, 'ana', 'pw')).toBe(2)
    expect([input(doc, 'user').value, input(doc, 'pass').value, seen]).toEqual(['ana', 'pw', ['user', 'pass']])
  })

  it('fills a generated password into the new password and its repeat, never the current one', () => {
    const doc = load('change-password.html')
    expect(fillNew(doc.getElementById('form')!, 'generated')).toBe(2)
    expect([input(doc, 'current').value, input(doc, 'pass').value, input(doc, 'confirm').value]).toEqual(['', 'generated', 'generated'])
  })
})
