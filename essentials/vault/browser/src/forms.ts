export type FieldKind = 'login' | 'new' | 'code'
export type Captured = { username: string; password: string }
export type RevealedPassword = (input: HTMLInputElement) => boolean

const CODE_HINT = /\b(otp|one[-_ ]?time|2fa|mfa|totp|verification[-_ ]?code|security[-_ ]?code|auth(entication)?[-_ ]?code|passcode)\b/i
const CODE_GROUP_HINT = /\b(otp|one[-_ ]?time|2fa|mfa|totp|verification[-_ ]?code|auth(entication)?[-_ ]?code|passcode)\b/i
const NEW_HINT = /sign[-_ ]?up|register|registration|create[-_ ]?account|new[-_ ]?password|confirm|reset|change[-_ ]?password/i
const TEXTUAL = new Set(['text', 'email', 'tel', ''])

function tokens(input: HTMLInputElement): string[] {
  return (input.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
}

function usable(input: HTMLInputElement): boolean {
  return !input.disabled && !input.readOnly && input.type !== 'hidden' && input.getClientRects().length > 0
}

function hints(el: Element | null): string {
  if (!el) return ''
  return ['id', 'name', 'placeholder', 'aria-label', 'action', 'class'].map((a) => el.getAttribute(a) ?? '').join(' ')
}

export function fieldScope(input: HTMLInputElement): ParentNode {
  const root = input.getRootNode()
  return input.form ?? (root instanceof ShadowRoot ? root : input.ownerDocument)
}

function inputsOf(root: ParentNode): HTMLInputElement[] {
  return [...root.querySelectorAll('input')].filter(usable)
}

function isPassword(input: HTMLInputElement, revealed?: RevealedPassword): boolean {
  return input.type === 'password' || (input.type === 'text' && revealed?.(input) === true)
}

function passwordsOf(root: ParentNode, revealed?: RevealedPassword): HTMLInputElement[] {
  return inputsOf(root).filter((i) => isPassword(i, revealed))
}

function isCode(input: HTMLInputElement): boolean {
  if (tokens(input).includes('one-time-code')) return true
  if (!TEXTUAL.has(input.type) && input.type !== 'number') return false
  return CODE_HINT.test(hints(input)) || CODE_HINT.test(labelText(input)) || splitCodeFields(input).length > 0
}

function labelText(input: HTMLInputElement): string {
  return [...(input.labels ?? [])].map((l) => l.textContent ?? '').join(' ')
}

function singleDigit(input: HTMLInputElement): boolean {
  return ['text', 'tel'].includes(input.type) && input.maxLength === 1
    && (input.inputMode === 'numeric' || input.type === 'tel' || ['[0-9]', '[0-9]*', '\\d', '\\d*'].includes(input.pattern))
}

function codeGroupLabel(group: Element): string {
  const root = group.getRootNode() as Document | ShadowRoot
  const referenced = (group.getAttribute('aria-labelledby') ?? '').split(/\s+/)
    .map((id) => id ? root.getElementById(id)?.textContent ?? '' : '').join(' ')
  return [hints(group), referenced, group.querySelector(':scope > legend')?.textContent ?? ''].join(' ')
}

function splitCodeFields(input: HTMLInputElement): HTMLInputElement[] {
  if (!singleDigit(input) || !usable(input)) return []
  const form = input.form
  for (let group = input.parentElement; group && group !== input.ownerDocument.body; group = group.parentElement) {
    const fields = inputsOf(group).filter((field) => field.form === form)
    const index = fields.indexOf(input)
    if (index < 0) break
    let start = index
    let end = index + 1
    while (start > 0 && singleDigit(fields[start - 1]!)) start--
    while (end < fields.length && singleDigit(fields[end]!)) end++
    const run = fields.slice(start, end)
    const codeMarked = CODE_GROUP_HINT.test(codeGroupLabel(group)) || run.some((field) =>
      tokens(field).includes('one-time-code') || CODE_GROUP_HINT.test(hints(field)) || CODE_GROUP_HINT.test(labelText(field)))
    if (codeMarked && run.length >= 4 && run.length <= 8) return run
    if (group === form) break
  }
  return []
}

function passwordKind(input: HTMLInputElement, revealed?: RevealedPassword): FieldKind {
  const t = tokens(input)
  if (t.includes('new-password')) return 'new'
  if (t.includes('current-password')) return 'login'
  const passwords = passwordsOf(fieldScope(input), revealed)
  if (passwords.length >= 3) return passwords.indexOf(input) === 0 ? 'login' : 'new'
  if (passwords.length === 2) return 'new'
  const form = input.form
  return NEW_HINT.test(hints(input)) || NEW_HINT.test(hints(form)) ? 'new' : 'login'
}

export function usernameFor(root: ParentNode, password?: HTMLInputElement): HTMLInputElement | null {
  const inputs = inputsOf(root)
  const named = inputs.find((i) => tokens(i).some((t) => t === 'username' || t === 'email'))
  if (named) return named
  const secret = password ?? inputs.find((i) => i.type === 'password')
  const before = secret ? inputs.slice(0, inputs.indexOf(secret)) : []
  return [...before].reverse().find((i) => TEXTUAL.has(i.type) && !isCode(i)) ?? null
}

export function classify(input: HTMLInputElement): FieldKind | null {
  if (!usable(input)) return null
  if (isCode(input)) return 'code'
  if (input.type === 'password') return passwordKind(input)
  if (!TEXTUAL.has(input.type)) return null
  const root = fieldScope(input)
  const passwords = passwordsOf(root)
  if (!passwords.length) return tokens(input).some((t) => t === 'username' || t === 'email') ? 'login' : null
  return usernameFor(root, passwords[0]) === input ? (passwordKind(passwords[0]!) === 'new' ? 'new' : 'login') : null
}

export function capture(root: ParentNode, revealed?: RevealedPassword): Captured | null {
  const passwords = passwordsOf(root, revealed).filter((p) => p.value)
  if (!passwords.length) return null
  const fresh = passwords.filter((p) => passwordKind(p, revealed) === 'new' && !tokens(p).includes('current-password'))
  const password = (fresh.at(-1) ?? passwords[0]!).value
  return { username: usernameFor(root, passwords[0])?.value.trim() ?? '', password }
}

// A page still asking for credentials is not evidence that a sign-in completed.
export function hasCredentialFields(root: ParentNode, revealed?: RevealedPassword): boolean {
  return [...root.querySelectorAll('input')].some((input) => isPassword(input, revealed) || isCode(input))
}

export function newPasswordFields(root: ParentNode, revealed?: RevealedPassword): HTMLInputElement[] {
  return passwordsOf(root, revealed).filter((p) => passwordKind(p, revealed) === 'new')
}

export function fillInput(input: HTMLInputElement, value: string): void {
  const view = input.ownerDocument.defaultView
  if (!view) return
  input.focus()
  Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')?.set?.call(input, value)
  input.dispatchEvent(new view.Event('input', { bubbles: true }))
  input.dispatchEvent(new view.Event('change', { bubbles: true }))
}

export function fillCode(input: HTMLInputElement, code: string): number {
  if (!usable(input) || !isCode(input) || !/^\d+$/.test(code)) return 0
  const fields = splitCodeFields(input)
  if (fields.length === 0) {
    if (input.maxLength > 0 && code.length > input.maxLength) return 0
    fillInput(input, code)
    return 1
  }
  if (fields.length !== code.length) return 0
  const form = input.form
  const root = input.getRootNode()
  let filled = 0
  for (const [index, field] of fields.entries()) {
    if (!field.isConnected || field.form !== form || field.getRootNode() !== root || !usable(field)) break
    fillInput(field, code[index]!)
    filled++
  }
  return filled
}

export function fillLogin(root: ParentNode, username: string, password: string): number {
  const secret = passwordsOf(root).find((p) => passwordKind(p) === 'login') ?? passwordsOf(root)[0]
  const user = usernameFor(root, secret)
  let filled = 0
  if (user && username) {
    fillInput(user, username)
    filled++
  }
  if (secret && password) {
    fillInput(secret, password)
    filled++
  }
  return filled
}

export function fillNew(root: ParentNode, password: string): number {
  const fields = newPasswordFields(root)
  fields.forEach((f) => fillInput(f, password))
  return fields.length
}
