import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import {
  cancelAbsence,
  decideAbsence,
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
import { adjustAccount, allowApp, listTypes, recalculate, saveFact, savePolicy, saveSetting, saveType } from './admin'
import { decideReduction, exitFigures, findings, keepRecord, markCertificate, monthExport, undoGiveBack } from './hr-desk'
import { saveBirth } from './births'
import { bookCompanyLeave } from './company-leave'
import { leaveImport } from './import'
import { countryRules } from './rules'
import { absentDays, absentOn, account } from './reads'
import { daily } from './schedule'

export default createWorker(app, {
  actions: {
    countryRules,
    account,
    requestAbsence,
    withdrawAbsence,
    decideAbsence,
    cancelAbsence,
    absentOn,
    absentDays,
    saveType,
    savePolicy,
    saveSetting,
    saveFact,
    adjustAccount,
    recalculate,
    allowApp,
    listTypes,
    markCertificate,
    undoGiveBack,
    decideReduction,
    keepRecord,
    exitFigures,
    monthExport,
    findings,
    saveBirth,
    bookCompanyLeave,
    ...leaveImport.actions,
  },
  triggers: { onAbsenceCreated, onAbsenceMoved, onApproved, onRejected, onApprovalWithdrawn, syncTimer, onEmploymentChanged, onEmploymentStarted, daily, ...leaveImport.triggers },
})
