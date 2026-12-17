import { createWorker, defineTrigger } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addActivity, listTimeline, recordActivity, sendMail } from './activities'
import { endAffiliation, linkAffiliation, updateAffiliation } from './affiliations'
import { clearObjection, mayContact, objectPerson, recordConsent, withdrawConsent } from './consent'
import { configureCrm, crmSetup, setCustomerNumberStart } from './customer-numbers'
import { dealFollowUp, dealHistory, ensurePipeline, deleteStage, listPipelines, moveDeal, openDeal, savePipeline, saveStage } from './deals'
import { crmImport } from './import'
import {
  addOrganizationDomain,
  addOrganizationExternalId,
  markOrganizationCustomer,
  markOrganizationFormer,
  matchOrganization,
  mergeOrganizations,
  reactivateOrganization,
  removeOrganizationDomain,
  removeOrganizationExternalId,
  revertOrganizationToProspect,
  updateOrganization,
  upsertOrganization,
} from './organizations'
import {
  addPersonEmail,
  addPersonExternalId,
  addPersonPhone,
  erasePerson,
  forgetErasedActivitiesFor,
  markPersonCustomer,
  markPersonFormer,
  matchPerson,
  mergePeople,
  reactivatePerson,
  removePersonEmail,
  removePersonExternalId,
  removePersonPhone,
  revertPersonToProspect,
  updatePerson,
  upsertPerson,
} from './people'
import { runDaily } from './sync'
import { dealBoard, listDealsView, listOrganizationsView, listPeopleView, updateDeal } from './views'
import {
  appAccessChoices,
  completeTask,
  deleteNote,
  deleteTask,
  deleteView,
  saveNote,
  saveReaderGrants,
  saveTask,
  saveView,
} from './workspace'

const daily = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '00:15' },
    as: 'app',
    description:
      'Ends affiliations past validTo, re-derives each person’s current organization, finishes erased-person purges and drops expired erased records with their history, and reconciles app reader grants.',
  },
  async (_event, ctx) => {
    await runDaily(ctx)
  },
)

const forgetActivities = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Continues batched removal of activities naming an erased person until none remain.',
  },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as { person?: unknown } | null
    if (typeof data?.person === 'string' && data.person) {
      await forgetErasedActivitiesFor(ctx, data.person)
    }
  },
)

export default createWorker(app, {
  actions: {
    upsertOrganization,
    matchOrganization,
    updateOrganization,
    addOrganizationDomain,
    removeOrganizationDomain,
    addOrganizationExternalId,
    removeOrganizationExternalId,
    markOrganizationCustomer,
    revertOrganizationToProspect,
    markOrganizationFormer,
    reactivateOrganization,
    mergeOrganizations,
    upsertPerson,
    matchPerson,
    updatePerson,
    addPersonEmail,
    removePersonEmail,
    addPersonPhone,
    removePersonPhone,
    addPersonExternalId,
    removePersonExternalId,
    markPersonCustomer,
    revertPersonToProspect,
    markPersonFormer,
    reactivatePerson,
    mergePeople,
    erasePerson,
    recordConsent,
    withdrawConsent,
    objectPerson,
    clearObjection,
    mayContact,
    setCustomerNumberStart,
    crmSetup,
    configureCrm,
    linkAffiliation,
    updateAffiliation,
    endAffiliation,
    listPipelines,
    ensurePipeline,
    dealFollowUp,
    savePipeline,
    saveStage,
    deleteStage,
    openDeal,
    moveDeal,
    dealHistory,
    updateDeal,
    listOrganizationsView,
    listPeopleView,
    listDealsView,
    dealBoard,
    recordActivity,
    addActivity,
    listTimeline,
    sendMail,
    saveNote,
    deleteNote,
    saveTask,
    completeTask,
    deleteTask,
    saveView,
    deleteView,
    saveReaderGrants,
    appAccessChoices,
    ...crmImport.actions,
  },
  triggers: {
    daily,
    forgetActivities,
    ...crmImport.triggers,
  },
})
