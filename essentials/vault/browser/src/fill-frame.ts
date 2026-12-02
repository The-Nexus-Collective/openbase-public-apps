export function fillFrame(origin: string, username: string, password: string): number {
  if (location.origin !== origin) return 0
  const shown = (el: HTMLInputElement) => !el.disabled && !el.readOnly && el.type !== 'hidden' && el.getClientRects().length > 0
  const inputs = [...document.querySelectorAll('input')].filter(shown)
  const secret = inputs.find((el) => el.type === 'password')
  const textual = (el: HTMLInputElement) => ['text', 'email', 'tel', ''].includes(el.type)
  const before = secret ? inputs.slice(0, inputs.indexOf(secret)) : inputs
  const user =
    inputs.find((el) => /\b(username|email)\b/.test(el.autocomplete)) ??
    [...before].reverse().find(textual)
  const set = (el: HTMLInputElement, value: string) => {
    el.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  let filled = 0
  if (user && username) {
    set(user, username)
    filled++
  }
  if (secret && password) {
    set(secret, password)
    filled++
  }
  return filled
}
