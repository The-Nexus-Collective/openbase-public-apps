import { defineStrings } from '@openbase/app-sdk'
import en from '../strings/en.json'
import de from '../strings/de.json'
import pl from '../strings/pl.json'
import nb from '../strings/nb.json'

export const strings = defineStrings('en', { en, pl, de, nb })
export const source = strings.for(strings.source)
export type Key = keyof typeof en
export type T = typeof source
export const label = (key: Key) => ({ label: source(key), titles: strings.byLanguage(key) })
