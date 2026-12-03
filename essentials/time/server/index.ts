import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { entryCreated, entryUpdated, flagChanged, flagCreated } from './days'
import { clockIn, clockOut, myEmployments, saveEntry, withdrawEntry } from './entries'
import { endFlag, setFlag } from './flags'
import { remindClock, remindMissing } from './reminders'
import { legalEntityList, saveSettings } from './settings'
import { askApprovals, decideWeek, weekApproved, weekDecided, weekRejected, weekWithdrawn } from './weeks'

export default createWorker(app, {
  actions: { saveSettings, legalEntityList, clockIn, clockOut, saveEntry, withdrawEntry, myEmployments, setFlag, endFlag, decideWeek },
  triggers: { entryCreated, entryUpdated, flagCreated, flagChanged, remindMissing, remindClock, askApprovals, weekApproved, weekRejected, weekWithdrawn, weekDecided },
})
