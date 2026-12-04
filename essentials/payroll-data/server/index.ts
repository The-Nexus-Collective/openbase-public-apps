import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { masterData, myPayrollData, payrollPeople, saveEmployer, saveMasterData } from './master'
import { approvalApproved, approvalRejected, approvalWithdrawn, decideProposal, openProposals, proposalCreated, proposalWithdrawn, proposeChange, withdrawProposal } from './proposals'
import { lawValues, legalEntityList, saveSettings } from './settings'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, lawValues, masterData, saveMasterData, payrollPeople, myPayrollData, saveEmployer, proposeChange, decideProposal, withdrawProposal, openProposals },
  triggers: { proposalCreated, proposalWithdrawn, approvalApproved, approvalRejected, approvalWithdrawn },
})
