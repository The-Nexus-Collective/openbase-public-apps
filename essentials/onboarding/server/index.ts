import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { onEmployeeChanged, onEmploymentChanged, onEmploymentLeft, onStepChanged, onStepCreated } from './events'
import { addRunStep, applyTemplate, changeTemplate, closeRun, closeRuns, editRunStep, setRunPeople, startOnboarding, startOnboardings } from './manage'
import { fileUploads, recordPreviousLeave } from './handoffs'
import { inviteAsGuest } from './guest'
import { onEmployeeErased, onEmployeeReduced } from './retention'
import { repeatTimer } from './added'
import { previewWelcome, sendWelcome, welcomeTimer } from './welcome'
import { attachLibraryFile, mailSenders } from './extras'
import { hiresWithoutRun, overview, stepReport } from './reports'
import { seedExamples } from './examples'
import { hrNames } from './hr-names'
import { onSignCancelled, onSignDeclined, onSigned, onSignExpired, sendForSigning, signTemplates } from './sign'
import { allowStepReader, stepReaderApps } from './step-events'
import { daily, digest, mailTimer } from './notices'
import { onHired, startTimer } from './start'
import { countryRules, seedCountryPack } from './packs'
import { exportRuns, getRun, getStep, listRuns, myTasks, runsOf } from './reads'
import { archiveStep, archiveTemplate, copyTemplate, deleteGroup, myAccess, saveGroup, saveStep, saveTemplate, setupCheck } from './setup'
import { listHrScopes, saveHrScope } from './scopes'
import { finishSetup, peopleReady } from './checklist'
import { handInPayrollData, onPayrollEntry, payrollForm, payrollTimer, refreshPayrollForm } from './payroll'
import { scopeCreated, scopeUpdated } from './scope-steps'
import { attachUpload, completeStep, reopenStep, saveAnswers, sendMail, skipStep } from './work'

export default createWorker(app, {
  actions: {
    hrNames,
    signTemplates,
    sendForSigning,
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
    payrollForm,
    handInPayrollData,
    refreshPayrollForm,
    startOnboarding,
    closeRun,
    setRunPeople,
    editRunStep,
    addRunStep,
    applyTemplate,
    changeTemplate,
    startOnboardings,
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
    seedCountryPack,
    fileUploads,
    recordPreviousLeave,
    countryRules,
    inviteAsGuest,
    previewWelcome,
    sendWelcome,
    attachLibraryFile,
    mailSenders,
    overview,
    stepReport,
    hiresWithoutRun,
    seedExamples,
    allowStepReader,
    stepReaderApps,
  },
  triggers: { onHired, startTimer, onEmploymentChanged, onEmployeeChanged, onEmploymentLeft, onStepChanged, onStepCreated, mailTimer, daily, digest, onEmployeeReduced, onEmployeeErased, repeatTimer, welcomeTimer, onSigned, onSignDeclined, onSignCancelled, onSignExpired, scopeCreated, scopeUpdated, onPayrollEntry, payrollTimer },
})
