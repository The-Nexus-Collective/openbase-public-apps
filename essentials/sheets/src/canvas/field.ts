/** Where BetterOffice's editor takes a formula: the cell being edited and the formula bar. */
export const FIELDS = '[data-testid="xlsx-cell-editor"], [data-testid="xlsx-formula-input"]'

export type Field = HTMLInputElement | HTMLTextAreaElement

export const fieldOf = (target: EventTarget | null): Field | null =>
  (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.matches(FIELDS) && !target.readOnly && !target.disabled
    ? target
    : null

/**
 * The editor holds the field's value in React, so a change of ours has to arrive the
 * way typing does: through the value setter of the element itself, with the caret set
 * before the event the editor listens for.
 */
export function writeInto(field: Field, text: string, caret: number) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, text)
  field.setSelectionRange(caret, caret)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
