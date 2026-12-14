import { isSlot, SVG, textOf, type DocElement, type DocNode, type PageDoc } from './doc'

/** Designed pages may name the section around the registration form themselves. */
function registrationLinks(doc: PageDoc): DocElement[] {
  const anchors = new Set(['#register'])
  const links: DocElement[] = []
  function visit(node: DocNode): boolean {
    if (typeof node === 'string') return false
    if (isSlot(node)) return node.s === 'registration'
    if (node.t === 'a' && node.a?.href?.startsWith('#')) links.push(node)
    let containsForm = false
    for (const child of node.k ?? []) if (visit(child)) containsForm = true
    // A link to an outer wrapper (often #top) is not a reservation button.
    if (!containsForm || !node.id) return containsForm
    anchors.add(`#${node.id}`)
    return false
  }
  doc.body.forEach(visit)
  return links.filter((link) => anchors.has(link.a!.href!))
}

export function linkLabels(doc: PageDoc): string[] {
  return [...new Set(registrationLinks(doc).map((link) => textOf(link) || link.a?.['aria-label'] || ''))]
}

/** Keep the designer's icons and styled spans when replacing the wording. */
function relabel(link: DocElement, label: string) {
  let placed = false
  function replace(node: DocNode): DocNode {
    if (typeof node === 'string') {
      if (!node.trim()) return node
      if (placed) return ''
      placed = true
      return label
    }
    if (isSlot(node) || SVG.has(node.t) || node.a?.['aria-hidden'] === 'true') return node
    if (node.k) node.k = node.k.map(replace)
    return node
  }
  replace(link)
  if (!placed) link.k = [label, ...(link.k ?? [])]
  if (link.a?.['aria-label']) link.a['aria-label'] = label
}

export function withButtonLabels(source: PageDoc, link?: string, submit?: string): PageDoc {
  const doc = structuredClone(source)
  if (link) for (const button of registrationLinks(doc)) relabel(button, link)
  if (submit) doc.form.submit = submit
  return doc
}
