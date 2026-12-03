export function fillFrame(origin: string, username: string, password: string): number {
  if (location.origin !== origin) return 0
  const shown = (el: HTMLInputElement) => !el.disabled && !el.readOnly && el.type !== 'hidden' && el.getClientRects().length > 0
  // The function is also serialized by chrome.scripting.executeScript.
  // Search open roots, but never combine credentials from different scopes.
  const scopes: Array<Document | ShadowRoot> = [document]
  for (const scope of scopes) {
    for (const el of scope.querySelectorAll('*')) if (el.shadowRoot) scopes.push(el.shadowRoot)
  }
  let focused = document.activeElement
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement
  const focusedRoot = focused?.getRootNode()
  const scopeInputs = (root: ParentNode) => [...root.querySelectorAll('input')].filter(shown)
  let inputs = scopeInputs(document)
  if (focused instanceof HTMLInputElement && focusedRoot instanceof ShadowRoot) {
    const local = scopeInputs(focused.form ?? focusedRoot)
    if (local.some((el) => el.type === 'password')) inputs = local
  }
  if (!inputs.some((el) => el.type === 'password')) {
    for (const scope of scopes.slice(1)) {
      const local = scopeInputs(scope)
      if (local.some((el) => el.type === 'password')) {
        inputs = local
        break
      }
    }
  }
  const secret = inputs.find((el) => el.type === 'password')
  if (secret?.form && secret.getRootNode() instanceof ShadowRoot) inputs = inputs.filter((el) => el.form === secret.form)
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
