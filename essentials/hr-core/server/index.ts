import { createWorker, defineTrigger } from '@openbase/app-sdk/server'
import { cancelSigning, dropPersonPreviews, personSignings, previewSigning, refreshSigningPreview, sendToSign, sendToSignMany, signingCompleted, signingPlan, signingTemplates, sweepPreviews } from './signing'
import app from '../openbase.app'
import { markStatementGiven, markStatementGivenOutside, markStatementsGivenOutside, recordStatementRequest, sendTermChangeReminders, termChangeList } from './term-changes'
import { sendDisabilityReportReminder } from './sgb9-report'
import { fileHoldList, saveFileHold, sendFileReminders } from './file-holds'
import { copyRequestList, saveCopyRequest, sendCopyRequestReminders } from './copy-requests'
import { dokExport } from './dok-export'
import { fingerprintOf, followedFingerprint, followingNote } from '../shared/synced'
import { defaultLegalEntity, listAll, type Ctx, type Rec } from './model'
import { daysOf, personDaysOf, refreshZones, zoneTurnedDay } from './zones'
import { hrImport } from './import'
import { readerApps, saveReaderApps, savePayApps, saveHealthApps, deleteCostCenter, deleteHrTeam, deleteJobTitle, deleteJobFamily, deleteJobLevel, deleteLegalEntity, deleteLocation, deleteTeam, deleteView, orgData, saveCostCenter, saveHrTeam, saveJobTitle, saveJobFamily, saveJobLevel, saveLegalEntity, saveLocation, saveTeam, saveView } from './org'
import { assign, bulkAssign, changeJob, endEmployment, hire, listPeople, personOverview, removeAssignment, removePersonalChange, savePersonalDetails, syncShareLists, takeBackExit, updateEmployment, updatePerson } from './people'
import { afterEmploymentChange, applyPersonalChanges, followAccount, refreshBirthdays, refreshDirectory, refreshManagers, refreshTeamHr, runDaily, scheduleOrgRefresh, sendPermitReminders, sendReminders, syncBirthday } from './sync'
import { deletePerson, dropErased, followRetention, reducePerson, retentionOverview, saveRetentionSettings } from './retention'
import { finishSetup } from './setup'
import { applyTeamChanges, cancelTeamChange, deletePlaceholder, orgChart, planTeamChange, savePlaceholder } from './chart'
import { deleteReminder, listReminders, saveReminder, sendHrReminders } from './reminders'
import { addNote, disabilityList, personData, removeHire, removeNote } from './record'
import { accountJoined, inviteAccounts, inviteFromApp, inviteImported, privateEmailOf, guestInvitedFor, turnIntoEmployee } from './accounts'
import { accountEnded, accountRestored, confirmAccessEnds, saveAccessSettings } from './access'
import { addMailAddress, createAccountWithoutMail, issueActivationCode, signOutPhones } from './phone-access'
import { acknowledgeDocument, addDocument, fileFromApp, documentCategoryList, deleteDocumentCategory, deleteDueDocuments, documentList, documentsDue, ensureCategories, personnelFile, refreshDocumentAccess, removeDocument, reviewDocument, saveDocumentCategory, sendDocumentExpiry, updateDocument } from './documents'
import { importWorkspaceTeams, sendTeamsToWorkspace, workspaceTeams } from './workspace-teams'
import { deleteWorkspaceGroup, saveWorkspaceGroup, sendGroupsToWorkspace, sendWorkspaceOrg, workspaceGroupKeeping } from './workspace-groups'
import { addPayComponent, adjustPay, dropOrphanPay, followPerson, payManagersFor, personPay, refreshPayOf, refreshPercentPay, removePay, removePayComponent, savePayComponent, setPay } from './pay'
import { identifyEmployments } from './identify'
import { approvalApproved, approvalRejected, personProposals, proposalChanged, proposalCreated, proposalHistory, withdrawProposal } from './proposal-flow'
import { essentialTerms } from './statement'
import { refreshGenderFigures, saveFigureSettings } from './gender'
import { ageBands } from './age'
import { compensationNames, employmentNames, genderFiguresNames, legalEntityNames, orgAssignmentNames, payComponentNames, personalDetailsNames, teamNames, workingTimeNames } from './value-names'
import { fixedTermsFor, extraLeaveFor, jobFactsFor, missingPersonalDetails, polishRetentionFor, reachesAge, severeDisabilityOn, workPermitOn } from './payroll-details'
import { sendSaturdayHolidays } from './saturday-holidays'
import { proposeWorkingTime, bulkWorkingTime, deleteCompanyDay, deleteTemplate, holidayRegions, personDays, plannedHours, publicHolidays, removeWorkingTime, saveCompanyDay, saveTemplate, setWorkingTime } from './time'
import { deleteEstablishment, deleteWorksCouncil, refreshCouncils, representationData, saveEstablishment, saveWorksCouncil } from './representation'

/**
 * Runs `follow` when a record changed beyond what HR Core derives for access,
 * then notes what it followed up on. HR Core's own writes of reader lists
 * then find nothing new and stop, instead of starting another full round.
 * A change someone else made while `follow` ran is not noted: its own run
 * follows it. A new record (`created`) not followed yet is noted as being
 * followed first (`followingNote`): the update runs its own writes raise while
 * it runs find that note and stop, instead of following the same record a
 * second time alongside it; a retry of its own run still follows it. Update
 * runs treat that note as followed, so it stays when the run is done.
 */
async function followUp<K extends 'employments' | 'employees'>(ctx: Ctx, collection: K, id: string, follow: (before: Rec<K>) => Promise<void>, created = false): Promise<void> {
  const read = (await ctx.db.collection(collection).get(id)) as Rec<K> | null
  if (!read) return
  const noted = fingerprintOf(collection, read as unknown as Record<string, unknown>)
  const following = followingNote(noted)
  if (read.syncedOf === noted || (!created && read.syncedOf === following)) return
  const named: 'employments' | 'employees' = collection
  const before = created && read.syncedOf !== following ? ((await ctx.db.collection(named).update(id, { syncedOf: following })) as unknown as Rec<K>) : read
  await follow(before)
  const after = await ctx.db.collection(named).get(id)
  if (!after) return
  const now = followedFingerprint(collection, before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>)
  // A new record's note stays `following` once it is done: update runs treat it as followed, and only a retry of its own run would follow again.
  if (now && after.syncedOf !== now && after.syncedOf !== followingNote(now)) await ctx.db.collection(named).update(id, { syncedOf: now })
}

const employmentCreated = defineTrigger(
  app,
  { on: { collection: 'employments', event: 'created' }, as: 'app', description: 'Moves a new employment and its person to the states their dates call for' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    // The personnel file's categories exist before HR files the first document.
    await ensureCategories(ctx)
    await followUp(ctx, 'employments', event.recordId, (before) => afterEmploymentChange(ctx, event.recordId, before), true)
  },
)

const employmentUpdated = defineTrigger(
  app,
  { on: { collection: 'employments', event: 'updated' }, as: 'app', description: 'Follows changed dates, managers and org values with the states and the reporting lines' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await followUp(ctx, 'employments', event.recordId, (before) => afterEmploymentChange(ctx, event.recordId, before))
    // A works council member whose employment ended drops out at once (works-council@1).
    if ((await ctx.db.collection('employments').get(event.recordId))?.state === 'left') await refreshCouncils(ctx)
  },
)

const personChanged = defineTrigger(
  app,
  { on: { collection: 'employees', event: 'updated' }, as: 'app', description: 'Keeps the company directory, who reads the person’s employments and documents, and the workspace’s departments in step with names and accounts' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await followUp(ctx, 'employees', event.recordId, async (before) => {
      // The directory follows in its refresh a few seconds later; who reads the person's employments, when the account changed.
      await scheduleOrgRefresh(ctx, 'directoryRefresh')
      // An erased person keeps only the name until the daily run deletes the record; their previews go at once.
      if (before.erasedOn) await dropPersonPreviews(ctx, event.recordId)
      const own = await listAll(ctx, 'employments', { employee: event.recordId })
      await followAccount(ctx, event.recordId, before, own)
      await refreshDocumentAccess(ctx, { employee: event.recordId })
      await followPerson(ctx, event.recordId, before, own)
    })
  },
)

const payWritten = defineTrigger(
  app,
  { on: { collection: 'payEntries', event: 'created' }, as: 'app', description: 'Writes who reads a new base pay entry, the managers above included' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const entry = await ctx.db.collection('payEntries').get(event.recordId)
    if (entry?.employment) await refreshPayOf(ctx, entry.employment)
  },
)

const componentWritten = defineTrigger(
  app,
  { on: { collection: 'payComponents', event: 'created' }, as: 'app', description: 'Writes who reads a new pay component, the managers above included' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const part = await ctx.db.collection('payComponents').get(event.recordId)
    if (part?.employment) await refreshPayOf(ctx, part.employment)
  },
)

const employmentDeleted = defineTrigger(
  app,
  { on: { collection: 'employments', event: 'deleted' }, as: 'app', description: 'Drops the base pay and pay components of a deleted employment' },
  async (event, ctx) => {
    if (event.kind === 'record') await dropOrphanPay(ctx)
  },
)

const orgRefresh = defineTrigger(
  app,
  {
    on: { timer: true },
    as: 'app',
    description: 'Refreshes the reporting lines, who reads each employment, HR teams’ reach and the directory once for all employment and person changes of a few seconds',
  },
  async (event, ctx) => {
    if (event.kind === 'timer') await refreshManagers(ctx, { delta: true })
  },
)

const directoryRefresh = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Refreshes the company directory once for all person changes of a few seconds' },
  async (event, ctx) => {
    if (event.kind === 'timer') await refreshDirectory(ctx, undefined, undefined, 2)
  },
)

const personDeleted = defineTrigger(
  app,
  { on: { collection: 'employees', event: 'deleted' }, as: 'app', description: 'Drops a deleted person from the company directory, and every preview of a document to sign for them' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await dropPersonPreviews(ctx, event.recordId)
    const [people, employments] = await Promise.all([listAll(ctx, 'employees'), listAll(ctx, 'employments')])
    await refreshDirectory(ctx, people, employments)
    await sendWorkspaceOrg(ctx, {}, { people, employments })
  },
)

const workspaceTeamCreated = defineTrigger(
  app,
  { on: { collection: 'teams', event: 'created' }, as: 'app', description: 'Sends a new team to the workspace’s departments, and the groups that follow teams' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await sendWorkspaceOrg(ctx)
  },
)

const workspaceTeamChanged = defineTrigger(
  app,
  { on: { collection: 'teams', event: 'updated' }, as: 'app', description: 'Sends a renamed or moved team, or new leads, to the workspace’s departments, and the groups that follow teams' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await sendWorkspaceOrg(ctx)
  },
)

const workspaceTeamDeleted = defineTrigger(
  app,
  { on: { collection: 'teams', event: 'deleted' }, as: 'app', description: 'Takes a deleted team out of the workspace’s departments and its groups' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await sendWorkspaceOrg(ctx)
  },
)

const teamCreated = defineTrigger(
  app,
  { on: { collection: 'hrTeams', event: 'created' }, as: 'app', description: 'Gives a new HR team access to the people it covers' },
  async (event, ctx) => {
    if (event.kind === 'record') await refreshTeamHr(ctx)
  },
)

const teamChanged = defineTrigger(
  app,
  { on: { collection: 'hrTeams', event: 'updated' }, as: 'app', description: 'Follows a changed HR team: who is in it, what it covers and its rights' },
  async (event, ctx) => {
    if (event.kind === 'record') await refreshTeamHr(ctx)
  },
)

const teamDeleted = defineTrigger(
  app,
  { on: { collection: 'hrTeams', event: 'deleted' }, as: 'app', description: 'Takes access from the members of a deleted HR team' },
  async (event, ctx) => {
    if (event.kind === 'record') await refreshTeamHr(ctx)
  },
)

const detailsChanged = defineTrigger(
  app,
  { on: { collection: 'personalDetails', event: 'updated' }, as: 'app', description: 'Shows or hides the birthday colleagues see, as the person agreed' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const details = await ctx.db.collection('personalDetails').get(event.recordId)
    if (details) await syncBirthday(ctx, details)
  },
)

const daily = defineTrigger(
  app,
  {
    on: { schedule: 'daily', at: '00:15' },
    as: 'app',
    description: 'Applies changes due today, starts and ends employments, keeps reporting lines, departments and groups, sends HR’s reminders and those the law calls for, counts by gender, updates percent pay, reminds HR of retention steps due (takes them where HR lets it), drops erased people',
  },
  async (_event, ctx) => {
    await defaultLegalEntity(ctx)
    await refreshZones(ctx)
    await ensureCategories(ctx)
    const days = await daysOf(ctx)
    const dayOfPerson = await personDaysOf(ctx, days)
    await applyPersonalChanges(ctx, days)
    await applyTeamChanges(ctx, days.company)
    await runDaily(ctx, days)
    await refreshCouncils(ctx)
    // Once a day even when nothing changed, so a write an admin rejected or a handover just chosen gets the current teams.
    await sendWorkspaceOrg(ctx, { force: true })
    await sendReminders(ctx, days)
    await sendPermitReminders(ctx, days)
    await sendSaturdayHolidays(ctx, days)
    await sendHrReminders(ctx, dayOfPerson)
    await sendDocumentExpiry(ctx, dayOfPerson)
    await sendTermChangeReminders(ctx, dayOfPerson)
    await sendDisabilityReportReminder(ctx, days.company)
    await sendFileReminders(ctx, dayOfPerson)
    await sendCopyRequestReminders(ctx, dayOfPerson)
    await refreshBirthdays(ctx)
    await refreshGenderFigures(ctx, days.company)
    await refreshPercentPay(ctx)
    await syncShareLists(ctx)
    await sweepPreviews(ctx)
    await followRetention(ctx, dayOfPerson)
    await dropErased(ctx, dayOfPerson)
  },
)

/**
 * The schedule runs at 00:15 in the platform's zone. People who work where
 * the day turns at another hour get their changes, starts and ends when their
 * own day turns: each hour checks whether a work location's day just turned.
 */
const zoneMidnight = defineTrigger(
  app,
  { on: { schedule: 'hourly', minute: 15 }, as: 'app', description: 'Applies changes due and starts and ends employments when the day turns at a work location in another time zone' },
  async (_event, ctx) => {
    if (!(await zoneTurnedDay(ctx))) return
    const days = await daysOf(ctx)
    await applyPersonalChanges(ctx, days)
    await runDaily(ctx, days)
    await refreshCouncils(ctx)
  },
)

export default createWorker(app, {
  actions: {
    representationData,
    saveEstablishment,
    deleteEstablishment,
    saveWorksCouncil,
    deleteWorksCouncil,
    hire,
    termChangeList,
    recordStatementRequest,
    markStatementGiven,
    markStatementGivenOutside,
    markStatementsGivenOutside,
    fileHoldList,
    saveFileHold,
    copyRequestList,
    saveCopyRequest,
    dokExport,
    inviteAccounts,
    inviteImported,
    inviteFromApp,
    guestInvitedFor,
    privateEmailOf,
    turnIntoEmployee,
    confirmAccessEnds,
    saveAccessSettings,
    createAccountWithoutMail,
    issueActivationCode,
    signOutPhones,
    addMailAddress,
    updatePerson,
    updateEmployment,
    endEmployment,
    takeBackExit,
    assign,
    changeJob,
    bulkAssign,
    removeAssignment,
    savePersonalDetails,
    removePersonalChange,
    listPeople,
    personOverview,
    setWorkingTime,
    setPay,
    adjustPay,
    addPayComponent,
    removePay,
    savePayComponent,
    removePayComponent,
    personPay,
    bulkWorkingTime,
    removeWorkingTime,
    plannedHours,
    publicHolidays,
    holidayRegions,
    saveTemplate,
    deleteTemplate,
    saveCompanyDay,
    deleteCompanyDay,
    saveTeam,
    deleteTeam,
    saveLocation,
    deleteLocation,
    saveLegalEntity,
    saveHrTeam,
    deleteHrTeam,
    orgData,
    saveView,
    deleteView,
    personDays,
    ageBands,
    employmentNames,
    teamNames,
    legalEntityNames,
    workingTimeNames,
    orgAssignmentNames,
    compensationNames,
    payComponentNames,
    personalDetailsNames,
    genderFiguresNames,
    missingPersonalDetails,
    reachesAge,
    workPermitOn,
    severeDisabilityOn,
    fixedTermsFor,
    jobFactsFor,
    payManagersFor,
    identifyEmployments,
    polishRetentionFor,
    extraLeaveFor,
    disabilityList,
    deleteLegalEntity,
    saveCostCenter,
    deleteCostCenter,
    saveJobTitle,
    deleteJobTitle,
    saveJobFamily,
    deleteJobFamily,
    saveJobLevel,
    deleteJobLevel,
    retentionOverview,
    saveRetentionSettings,
    finishSetup,
    reducePerson,
    deletePerson,
    addNote,
    removeNote,
    personnelFile,
    documentCategoryList,
    addDocument,
    fileFromApp,
    updateDocument,
    removeDocument,
    acknowledgeDocument,
    reviewDocument,
    documentList,
    documentsDue,
    deleteDueDocuments,
    saveDocumentCategory,
    deleteDocumentCategory,
    personData,
    removeHire,
    saveReminder,
    deleteReminder,
    listReminders,
    orgChart,
    readerApps,
    saveReaderApps,
    savePayApps,
    saveHealthApps,
    workspaceTeams,
    sendTeamsToWorkspace,
    importWorkspaceTeams,
    workspaceGroupKeeping,
    sendGroupsToWorkspace,
    saveWorkspaceGroup,
    deleteWorkspaceGroup,
    savePlaceholder,
    deletePlaceholder,
    planTeamChange,
    cancelTeamChange,
    proposeWorkingTime,
    withdrawProposal,
    personProposals,
    proposalHistory,
    essentialTerms,
    signingTemplates,
    sendToSign,
    signingPlan,
    sendToSignMany,
    previewSigning,
    refreshSigningPreview,
    cancelSigning,
    personSignings,
    saveFigureSettings,
    ...hrImport.actions,
  },
  triggers: { accountJoined, accountEnded, accountRestored, orgRefresh, directoryRefresh, employmentCreated, employmentUpdated, employmentDeleted, payWritten, componentWritten, personChanged, personDeleted, teamCreated, teamChanged, teamDeleted, workspaceTeamCreated, workspaceTeamChanged, workspaceTeamDeleted, detailsChanged, daily, zoneMidnight, proposalCreated, proposalChanged, approvalApproved, approvalRejected, signingCompleted, ...hrImport.triggers },
})
