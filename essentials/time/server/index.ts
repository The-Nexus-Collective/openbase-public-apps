import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { accountBalance, allowApp, bookAccount, drawingApps, drawTimeOff, myBalances, releaseTimeOff, reverseBooking } from './account'
import { entryCreated, entryUpdated, flagChanged, flagCreated } from './days'
import { clockIn, clockOut, myEmployments, saveEntry, withdrawEntry } from './entries'
import { collectPdf, exportTimesheet, listEntries, timesheetDays, workingTimeRules, monthHistory } from './extras'
import { endFlag, setFlag } from './flags'
import { remindClock, remindMissing } from './reminders'
import { absenceApproved, absenceCancelled, absenceChanged, recompute } from './recalc'
import { assignPolicy, endAssignment, savePolicy } from './policies'
import { saveHrScope } from './scopes'
import { onEmployeeChanged, timeImport, waitingRows } from './import'
import { continueRun, employeeErased, employeeReduced } from './erase'
import { closeMonth, closeMonths, exportMonth, holdRecords, reopenMonth, retention } from './months'
import { allowMonthReader, closedThrough, monthChanged, monthCreated, monthMoved, monthReaderApps, readersChanged, readersMade, syncPayrollMonths } from './payroll'
import { legalEntityList, saveSettings } from './settings'
import { allowSettingsReader, legalEntityValues, settingsReaderApps } from './legal-entity-values'
import { finishSetup, peopleReady } from './setup'
import { dayZones } from './zones'
import { askApprovals, decideWeek, expireWeek, weekApproved, weekDecided, weekRejected, weekWithdrawn } from './weeks'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, clockIn, clockOut, saveEntry, withdrawEntry, myEmployments, setFlag, endFlag, decideWeek, accountBalance, drawTimeOff, releaseTimeOff, bookAccount, reverseBooking, myBalances, allowApp, drawingApps, closeMonth, reopenMonth, exportMonth, holdRecords, listEntries, exportTimesheet, workingTimeRules, collectPdf, timesheetDays, monthHistory, savePolicy, assignPolicy, endAssignment, saveHrScope, allowMonthReader, monthReaderApps, closedThrough, legalEntityValues, allowSettingsReader, settingsReaderApps, dayZones, finishSetup, peopleReady, waitingRows, ...timeImport.actions },
  triggers: { entryCreated, entryUpdated, flagCreated, flagChanged, remindMissing, remindClock, askApprovals, weekApproved, weekRejected, weekWithdrawn, weekDecided, closeMonths, retention, continueRun, employeeReduced, employeeErased, expireWeek, absenceApproved, absenceCancelled, absenceChanged, recompute, onEmployeeChanged, monthCreated, monthChanged, monthMoved, readersChanged, readersMade, syncPayrollMonths, ...timeImport.triggers },
})
