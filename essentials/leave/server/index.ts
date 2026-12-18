import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import {
  askCancellation,
  cancelAbsence,
  decideAbsence,
  decideCancellation,
  editAbsence,
  endAbsence,
  onAbsenceCreated,
  onAbsenceMoved,
  onApprovalWithdrawn,
  onApproved,
  onEmploymentChanged,
  onEmploymentStarted,
  onRejected,
  requestAbsence,
  syncTimer,
  withdrawAbsence,
} from './absences'
import { absenceApps, adjustAccount, allowApp, archivePolicy, copyPolicy, deletePolicy, legalEntities, listTypes, recalculate, saveFact, savePolicy, saveSetting, saveType, setLeavePlan, undoAdjustment } from './admin'
import { balanceExport, decideReduction, exitFigures, findings, keepRecord, markCertificate, monthExport, undoGiveBack } from './hr-desk'
import { sendCertificate } from './certificates'
import { saveBirth } from './births'
import { bookCompanyLeave } from './company-leave'
import { ezlaApply, ezlaCheck } from './ezla'
import { bookWaiting, leaveImport, onEmployeeChanged, waitingRows } from './import'
import { allowPayrollApp, payrollApps, payrollBalance, payrollExit, payrollMonth, payrollProtection, savePreviousEmployer } from './payroll'
import { countryRules } from './rules'
import { onEmployeeErased, onEmployeeReduced } from './forget'
import { listHrScopes, saveHrScope } from './scopes'
import { absentDays, absentOn, account, dayZones, getAbsence, holidays, listAbsences, teams } from './reads'
import { daily, nightStep } from './schedule'
import { finishSetup, peopleReady } from './setup'

export default createWorker(app, {
  actions: {
    countryRules,
    listHrScopes,
    saveHrScope,
    account,
    requestAbsence,
    withdrawAbsence,
    decideAbsence,
    cancelAbsence,
    editAbsence,
    endAbsence,
    askCancellation,
    decideCancellation,
    absentOn,
    absentDays,
    saveType,
    savePolicy,
    copyPolicy,
    archivePolicy,
    deletePolicy,
    saveSetting,
    saveFact,
    adjustAccount,
    undoAdjustment,
    recalculate,
    absenceApps,
    allowApp,
    finishSetup,
    peopleReady,
    listTypes,
    legalEntities,
    setLeavePlan,
    markCertificate,
    undoGiveBack,
    decideReduction,
    keepRecord,
    exitFigures,
    monthExport,
    balanceExport,
    payrollMonth,
    payrollExit,
    payrollProtection,
    payrollBalance,
    savePreviousEmployer,
    payrollApps,
    allowPayrollApp,
    sendCertificate,
    listAbsences,
    getAbsence,
    holidays,
    teams,
    dayZones,
    findings,
    saveBirth,
    bookCompanyLeave,
    ezlaCheck,
    ezlaApply,
    ...leaveImport.actions,
    waitingRows,
  },
  triggers: { onAbsenceCreated, onAbsenceMoved, onApproved, onRejected, onApprovalWithdrawn, syncTimer, onEmploymentChanged, onEmploymentStarted, daily, nightStep, onEmployeeReduced, onEmployeeErased, onEmployeeChanged, bookWaiting, ...leaveImport.triggers },
})
