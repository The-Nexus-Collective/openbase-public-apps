import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { analyticsOverview, birthdaysAhead, changeReport, deleteReport, filterOptions, genderFigures, headcountOn, runReport, saveReport, turnoverOver } from './reports'
import { dayZones } from './zones'

export default createWorker(app, {
  actions: { analyticsOverview, filterOptions, headcountOn, turnoverOver, changeReport, birthdaysAhead, genderFigures, runReport, saveReport, deleteReport, dayZones },
})
