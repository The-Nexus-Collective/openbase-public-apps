import { useReadAction } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import { hrName, type HrNames } from '../shared/hr-names'
import type { NameOf } from './format'
import { useT } from './i18n'

/** HR Core's word for a value in the reader's language, HR Analytics' own while HR Core names none (OPEN-267 #32). */
export function useHrNames(): NameOf {
  const { lang } = useT()
  const { data } = useReadAction<{ fields: HrNames }>(app, 'hrNames', {}, { collections: [] })
  return (field, value, own) => hrName(data?.fields, field, value, lang, own)
}
