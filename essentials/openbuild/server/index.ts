import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'

export default createWorker(app, { actions: {} })
