import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { analyticsOverview, changeReport, deleteReport, filterOptions, headcountOn, runReport, saveReport, turnoverOver } from './reports'

export default createWorker(app, {
  actions: { analyticsOverview, filterOptions, headcountOn, turnoverOver, changeReport, runReport, saveReport, deleteReport },
})
