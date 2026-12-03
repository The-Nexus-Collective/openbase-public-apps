export function fillFrame(origin: string, username: string, password: string, mode?: 'probe' | 'navigation'): number {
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
  const tokens = (el: HTMLInputElement) => el.autocomplete.toLowerCase().split(/\s+/)
  const eligible = (el: HTMLInputElement) =>
    !tokens(el).some((token) => token === 'new-password' || token === 'one-time-code' || token.startsWith('cc-'))
  const textual = (el: HTMLInputElement) => ['text', 'email', 'tel', ''].includes(el.type) && eligible(el)
  const scopeInputs = (root: ParentNode) => [...root.querySelectorAll('input')].filter(shown)
  const newPassword = /sign[-_ ]?up|register|registration|create[-_ ]?account|new[-_ ]?password|confirm|reset|change[-_ ]?password/i
  const hints = (el: Element | null) => ['id', 'name', 'action', 'aria-label', 'placeholder']
    .map((attr) => el?.getAttribute(attr) ?? '').join(' ')
  const signIn = (inputs: HTMLInputElement[]) => {
    const passwords = inputs.filter((el) => el.type === 'password' && el.form)
    const secret = passwords.find((el) => eligible(el) && tokens(el).includes('current-password')) ??
      passwords.find((el) => eligible(el) &&
        passwords.filter((candidate) => candidate.form === el.form).length === 1 &&
        !newPassword.test(hints(el) + ' ' + hints(el.form)))
    if (!secret) return null
    const fields = inputs.filter((el) => el.form === secret.form)
    const before = fields.slice(0, fields.indexOf(secret))
    const user = fields.find((el) => textual(el) && tokens(el).includes('username')) ??
      before.find((el) => textual(el) && tokens(el).includes('email')) ??
      [...before].reverse().find(textual)
    return { user, secret }
  }
  const inputScopes = scopes.map(scopeInputs)
  if (focused instanceof HTMLInputElement && focusedRoot instanceof ShadowRoot) {
    inputScopes.unshift(scopeInputs(focused.form ?? focusedRoot))
  }
  const target = inputScopes.map(signIn).find((result) => result !== null)
  // Preserve the explicitly marked username step in navigation mode, but do
  // not treat a form with a rejected password field as a username-only login.
  const usernameOnly = !target && mode ? inputScopes.flat().find((el) =>
    textual(el) && tokens(el).includes('username') && !newPassword.test(hints(el) + ' ' + hints(el.form)) &&
    (el.form
      ? !Array.from(el.form.elements).some((field) => field instanceof HTMLInputElement && field.type === 'password')
      : !scopeInputs(el.getRootNode() as Document | ShadowRoot).some((field) => field.type === 'password'))) : undefined
  const user = target?.user ?? usernameOnly, secret = target?.secret
  if (mode === 'probe') return user || secret ? 1 : 0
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
