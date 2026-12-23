import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { dictationActions } from './actions'

export default createWorker(app, {
  actions: dictationActions,
})
