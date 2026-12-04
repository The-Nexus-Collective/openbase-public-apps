import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { answerAbsence, closeApproved, closeList, closeMonth, closeRejected, monthOverview, personMonth, remindClose, reopenMonth, reviewPerson } from './close'
import { exportColumns, makeExport, saveMapping } from './exports'
import { releasePayslips, uploadPayslip } from './payslips'
import { allowApp, askingApps, childrenFact, insuranceFact, minimumWageRecords } from './facts'
import { masterData, myPayrollData, payrollPeople, saveEmployer, saveMasterData } from './master'
import { approvalApproved, approvalRejected, approvalWithdrawn, decideProposal, openProposals, proposalCreated, proposalWithdrawn, proposeChange, withdrawProposal } from './proposals'
import { lawValues, legalEntityList, saveSettings } from './settings'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, lawValues, masterData, saveMasterData, payrollPeople, myPayrollData, saveEmployer, proposeChange, decideProposal, withdrawProposal, openProposals, insuranceFact, childrenFact, minimumWageRecords, allowApp, askingApps, monthOverview, personMonth, answerAbsence, reviewPerson, closeMonth, reopenMonth, closeList, makeExport, saveMapping, exportColumns, uploadPayslip },
  triggers: { proposalCreated, proposalWithdrawn, approvalApproved, approvalRejected, approvalWithdrawn, closeApproved, closeRejected, remindClose, releasePayslips },
})
