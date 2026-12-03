import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { clockIn, clockOut, myEmployments, saveEntry, withdrawEntry } from './entries'
import { legalEntityList, saveSettings } from './settings'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, clockIn, clockOut, saveEntry, withdrawEntry, myEmployments },
})
