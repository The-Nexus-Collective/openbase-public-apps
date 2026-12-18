import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { onEmployeeChanged, onEmploymentChanged, onEmploymentLeft, onStepChanged } from './events'
import { onLeaving, startTimer } from './start'
import { addRunStep, applyTemplate, cancelRun, changeTemplate, closeRun, closeRuns, editRunStep, releaseRun, setNotice, startOffboarding, startOffboardings } from './manage'
import { daily, digest, mailTimer } from './notices'
import { recordConsent, recordDismissal, recordHearing, stopChecks } from './dismissal'
import { countryRules, seedCountryPack } from './packs'
import { askReference, onReferenceCancelled, onReferenceIssued } from './reference'
import { onEmployeeErased, onEmployeeReduced } from './retention'
import { hrNames } from './hr-names'
import { onSignCancelled, onSignDeclined, onSigned, onSignExpired, sendForSigning, signTemplates } from './sign'
import { documentDrawn, documentsOf, draftDocument, fileExitDocument, issueDocument, recordDelivery, saveDocument, seedDocuments } from './documents'
import { exportRuns, getRun, getStep, listRuns, myTasks, runsOf } from './reads'
import { listHrScopes, saveHrScope } from './scopes'
import { finishSetup, peopleReady } from './checklist'
import { scopeCreated, scopeUpdated } from './scope-steps'
import { archiveStep, archiveTemplate, copyTemplate, deleteGroup, myAccess, saveGroup, saveStep, saveTemplate, setupCheck } from './setup'
import { attachUpload, completeStep, reopenStep, saveAnswers, sendMail, skipStep } from './work'

export default createWorker(app, {
  actions: {
    hrNames,
    saveStep,
    archiveStep,
    saveGroup,
    deleteGroup,
    saveTemplate,
    copyTemplate,
    archiveTemplate,
    setupCheck,
    myAccess,
    listHrScopes,
    saveHrScope,
    finishSetup,
    peopleReady,
    startOffboarding,
    releaseRun,
    setNotice,
    cancelRun,
    stopChecks,
    recordHearing,
    recordConsent,
    recordDismissal,
    seedDocuments,
    draftDocument,
    saveDocument,
    issueDocument,
    fileExitDocument,
    recordDelivery,
    documentsOf,
    seedCountryPack,
    askReference,
    signTemplates,
    sendForSigning,
    countryRules,
    closeRun,
    editRunStep,
    addRunStep,
    applyTemplate,
    changeTemplate,
    startOffboardings,
    closeRuns,
    saveAnswers,
    completeStep,
    sendMail,
    attachUpload,
    skipStep,
    reopenStep,
    listRuns,
    getRun,
    runsOf,
    getStep,
    myTasks,
    exportRuns,
  },
  triggers: { onLeaving, startTimer, onEmploymentChanged, onEmployeeChanged, onEmploymentLeft, onStepChanged, mailTimer, daily, digest, documentDrawn, onReferenceIssued, onReferenceCancelled, onSigned, onSignDeclined, onSignCancelled, onSignExpired, onEmployeeReduced, onEmployeeErased, scopeCreated, scopeUpdated },
})
