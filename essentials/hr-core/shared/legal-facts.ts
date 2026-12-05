/** Statutory postings a German employer makes available where people work (OD14); which apply is the legal entity's, set by HR. */
export const POSTINGS = ['agg', 'arbzg', 'muschg', 'jarbschg'] as const
export type Posting = (typeof POSTINGS)[number]

/** The occupational check-up occasions of a job (ArbMedVV): short texts, never anything about a person. */
export const MAX_CHECKUPS = 20
export const MAX_CHECKUP_LENGTH = 200

/** An employment's job title is free text; it names a listed job title when both match, ignoring case and outer spaces. */
export const sameJobTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Check-up occasions as HR typed them: trimmed, empty and repeated ones dropped, in order. */
export function cleanCheckups(list: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of list) {
    const text = raw.trim()
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out
}
