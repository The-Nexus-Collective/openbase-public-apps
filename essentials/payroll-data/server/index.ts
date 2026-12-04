import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { allowApp, askingApps, childrenFact, insuranceFact, minimumWageRecords } from './facts'
import { masterData, myPayrollData, payrollPeople, saveEmployer, saveMasterData } from './master'
import { approvalApproved, approvalRejected, approvalWithdrawn, decideProposal, openProposals, proposalCreated, proposalWithdrawn, proposeChange, withdrawProposal } from './proposals'
import { lawValues, legalEntityList, saveSettings } from './settings'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, lawValues, masterData, saveMasterData, payrollPeople, myPayrollData, saveEmployer, proposeChange, decideProposal, withdrawProposal, openProposals, insuranceFact, childrenFact, minimumWageRecords, allowApp, askingApps },
  triggers: { proposalCreated, proposalWithdrawn, approvalApproved, approvalRejected, approvalWithdrawn },
})
