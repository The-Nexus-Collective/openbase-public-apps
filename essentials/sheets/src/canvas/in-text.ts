/** Text is typed into a field, e.g. a cell being edited: its keys and its clipboard stay the browser's. */
export function inText(target: EventTarget | null): boolean {
  const field = target instanceof Element ? target.closest('input, textarea, select, [contenteditable]') : null
  return field !== null && field.getAttribute('contenteditable') !== 'false'
}
