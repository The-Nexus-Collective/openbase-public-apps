import type { AnyCollections, AnyField, CollectionDefinition } from '@openbase/app-sdk'

/** Where a field's names come from: the app's strings, one table per language. */
export type FieldNames = {
  readonly source: string
  table(language: string): { readonly [key: string]: string } | undefined
  byLanguage(key: string): Record<string, string>
}

/** The key of a field's name in the app's strings: `field.` and its label in words, as `field.legal-entity` (OPEN-303). */
export function fieldKey(label: string): string {
  return `field.${label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')}`
}

/**
 * The collections with each field named in every language the app ships, so the shell's guarantees, "Who reads this
 * data", the reach of a grant and the contract field lists show each person theirs (OPEN-303). A field with `titles` of
 * its own keeps them; a label without a name in `names` fails the build rather than stay in English.
 */
export function withFieldTitles<C extends AnyCollections>(collections: C, names: FieldNames): C {
  const source = names.table(names.source) ?? {}
  const named = (collection: string, def: CollectionDefinition<Record<string, AnyField>>) => ({
    ...def,
    fields: Object.fromEntries(
      Object.entries(def.fields).map(([field, f]) => {
        if (!f.label || f.titles) return [field, f]
        const key = fieldKey(f.label)
        if (!Object.hasOwn(source, key)) throw new Error(`${collection}.${field}: the strings have no ${key} for "${f.label}"`)
        return [field, { ...f, titles: names.byLanguage(key) }]
      }),
    ),
  })
  return Object.fromEntries(Object.entries(collections).map(([name, def]) => [name, named(name, def)])) as C
}
