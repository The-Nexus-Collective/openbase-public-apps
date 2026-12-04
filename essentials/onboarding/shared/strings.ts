import { defineStrings, type StringKey } from '@openbase/app-sdk'
import de from '../strings/de.json'
import en from '../strings/en.json'
import nb from '../strings/nb.json'
import pl from '../strings/pl.json'

// English is the source; an Essential ships every platform language (ADR 0051).
export const strings = defineStrings('en', { en, de, pl, nb })

export type Key = StringKey<keyof typeof en>

/** The string of a setup-check finding, e.g. `engine.step.noItems` → `problem_engine_step_noItems`. */
export const problemKey = (code: string) => `problem_${code.replace(/[.-]/g, '_')}` as Key
