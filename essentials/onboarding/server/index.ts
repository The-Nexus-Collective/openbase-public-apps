import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { archiveStep, archiveTemplate, copyTemplate, deleteGroup, myAccess, saveGroup, saveStep, saveTemplate, setupCheck } from './setup'

export default createWorker(app, {
  actions: { saveStep, archiveStep, saveGroup, deleteGroup, saveTemplate, copyTemplate, archiveTemplate, setupCheck, myAccess },
  triggers: {},
})
