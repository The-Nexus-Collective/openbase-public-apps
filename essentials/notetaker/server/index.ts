import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import {
  editNote,
  myNotes,
  note,
  panel,
  regenerate,
  saveSettings,
  settingsAction,
  share,
  shareOptions,
  takeNotes,
  tickAction,
} from './actions'
import {
  ensureNote,
  generate,
  onMeetingEnded,
  onMeetingStarted,
  onSettingsCreated,
  onSettingsUpdated,
  poll,
  startForParticipant,
} from './triggers'

export default createWorker(app, {
  actions: {
    panel,
    takeNotes,
    note,
    myNotes,
    editNote,
    regenerate,
    tickAction,
    shareOptions,
    share,
    settings: settingsAction,
    saveSettings,
  },
  triggers: {
    onMeetingStarted,
    startForParticipant,
    onMeetingEnded,
    poll,
    generate,
    ensureNote,
    onSettingsCreated,
    onSettingsUpdated,
  },
})
