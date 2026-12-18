import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { answerAbsence, closeApproved, closeList, closeMonth, closeRejected, closeSubmitted, closeWithdrawn, monthOverview, personMonth, remindClose, reopenMonth, reviewPerson, withdrawClose } from './close'
import { exportColumns, listExports, makeExport, saveMapping } from './exports'
import { releasePayslips, uploadPayslip } from './payslips'
import { fileDocuments } from './personnel-file'
import { employeeErased, employeeReduced, holdRecords, purge } from './retention'
import { payrollImport } from './import'
import { inviteAdvisor, myAccess, saveTeam, teamChanged } from './teams'
import { allowApp, askingApps, childrenFact, insuranceFact, minimumWageRecords } from './facts'
import { allowExitReader, exitMonth, exitReaderApps } from './exit'
import { allowProposer, proposalFields, proposeFor, proposerApps } from './handover'
import { masterData, myPayrollData, payrollPeople, saveEmployer, saveMasterData } from './master'
import { approvalApproved, approvalRejected, approvalWithdrawn, decideProposal, openProposals, proposalCreated, proposalWithdrawn, proposeChange, withdrawProposal } from './proposals'
import { finishSetup, lawValues, legalEntityList, peopleReady, saveSettings } from './settings'
import { hrNames } from './hr-names'

export default createWorker(app, {
  actions: { hrNames, saveSettings, legalEntityList, lawValues, masterData, saveMasterData, payrollPeople, myPayrollData, saveEmployer, proposeChange, decideProposal, withdrawProposal, openProposals, insuranceFact, childrenFact, minimumWageRecords, allowApp, askingApps, exitMonth, allowExitReader, exitReaderApps, proposalFields, proposeFor, allowProposer, proposerApps, monthOverview, personMonth, answerAbsence, reviewPerson, closeMonth, withdrawClose, reopenMonth, closeList, makeExport, listExports, saveMapping, exportColumns, uploadPayslip, fileDocuments, saveTeam, inviteAdvisor, myAccess, holdRecords, finishSetup, peopleReady, ...payrollImport.actions },
  triggers: { proposalCreated, proposalWithdrawn, approvalApproved, approvalRejected, approvalWithdrawn, closeApproved, closeRejected, closeSubmitted, closeWithdrawn, remindClose, releasePayslips, teamChanged, purge, employeeReduced, employeeErased, ...payrollImport.triggers },
})
