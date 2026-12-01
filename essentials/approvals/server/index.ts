import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { allowApp, callingApps, deletePolicy, deleteRole, endDelegation, saveDelegation, savePolicy, saveRole } from './admin'
import { decide, reassignStep } from './decide'
import { request, withdraw } from './request'
import { daily } from './schedule'

export default createWorker(app, {
  actions: { request, withdraw, decide, reassignStep, savePolicy, deletePolicy, saveRole, deleteRole, saveDelegation, endDelegation, allowApp, callingApps },
  triggers: { daily },
})
