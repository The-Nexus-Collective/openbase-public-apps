import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { onEmployeeErased, onEmployeeReduced, onEmploymentChanged } from './events'
import { archiveModule, listModules, saveModule } from './modules'
import {
  cancelReference,
  correctReference,
  draftReference,
  finalizeReference,
  getReference,
  issueReference,
  listReferences,
  myAccess,
  printReference,
  onReferenceCreated,
  referencePrinted,
  referencesOf,
  reopenReference,
  requestReference,
  saveAssessment,
  saveDraft,
  signerChoices,
  updateReference,
} from './references'

export default createWorker(app, {
  actions: {
    requestReference,
    updateReference,
    signerChoices,
    saveAssessment,
    draftReference,
    saveDraft,
    finalizeReference,
    reopenReference,
    printReference,
    issueReference,
    cancelReference,
    correctReference,
    listReferences,
    getReference,
    referencesOf,
    myAccess,
    listModules,
    saveModule,
    archiveModule,
  },
  triggers: { onEmploymentChanged, onEmployeeReduced, onEmployeeErased, referencePrinted, onReferenceCreated },
})
