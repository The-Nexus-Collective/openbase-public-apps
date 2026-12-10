import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { coachActions } from './actions'
import { coachPurgeScheduleTrigger, coachSessionTrigger } from './report'
import { COACH_SESSION_TRIGGER } from './types'

export default createWorker(app, {
  actions: coachActions,
  triggers: {
    [COACH_SESSION_TRIGGER]: coachSessionTrigger,
    coachPurge: coachPurgeScheduleTrigger,
  },
})
