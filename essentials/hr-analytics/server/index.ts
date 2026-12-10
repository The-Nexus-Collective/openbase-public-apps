import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { analyticsOverview, birthdaysAhead, changeReport, deleteReport, filterOptions, genderFigures, headcountOn, runReport, saveReport, turnoverOver } from './reports'
import { dayZones } from './zones'
import { hrNames } from './hr-names'

export default createWorker(app, {
  actions: { hrNames, analyticsOverview, filterOptions, headcountOn, turnoverOver, changeReport, birthdaysAhead, genderFigures, runReport, saveReport, deleteReport, dayZones },
})
