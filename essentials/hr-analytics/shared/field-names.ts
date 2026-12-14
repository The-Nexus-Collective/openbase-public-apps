import { defineStrings } from '@openbase/app-sdk'

// The names of HR Analytics's fields in every platform language, keyed by `fieldKey(label)` (OPEN-303). HR Analytics keeps its
// other texts in code too (src/i18n.ts); these name the fields on the shell's data and role pages.
const en = {
  "field.kind": "Kind",
  "field.made-by": "Made by",
  "field.name": "Name",
  "field.settings": "Settings",
  "field.shared-with": "Shared with",
  "field.template": "Template",
}

type Names = Record<keyof typeof en, string>

const de: Names = {
  "field.kind": "Art",
  "field.made-by": "Erstellt von",
  "field.name": "Name",
  "field.settings": "Einstellungen",
  "field.shared-with": "Geteilt mit",
  "field.template": "Vorlage",
}

const pl: Names = {
  "field.kind": "Rodzaj",
  "field.made-by": "Utworzone przez",
  "field.name": "Nazwa",
  "field.settings": "Ustawienia",
  "field.shared-with": "Udostępnione dla",
  "field.template": "Szablon",
}

const nb: Names = {
  "field.kind": "Type",
  "field.made-by": "Laget av",
  "field.name": "Navn",
  "field.settings": "Innstillinger",
  "field.shared-with": "Delt med",
  "field.template": "Mal",
}

export const fieldNames = defineStrings('en', { en, de, pl, nb })
