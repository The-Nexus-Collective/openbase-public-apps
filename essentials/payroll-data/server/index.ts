import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { lawValues, legalEntityList, saveSettings } from './settings'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, lawValues },
})
