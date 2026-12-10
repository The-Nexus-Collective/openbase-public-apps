import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { bandData, deleteBand, saveBand } from './bands'
import { deleteCategory, evaluationData, saveCategory, saveEvaluation, saveWeights, suggestCategories } from './evaluation'
import { personPositions, positions } from './positions'
import { finishSetup, myAccess, setupState } from './setup'

export default createWorker(app, {
  actions: {
    myAccess,
    setupState,
    finishSetup,
    bandData,
    saveBand,
    deleteBand,
    positions,
    personPositions,
    evaluationData,
    saveWeights,
    saveEvaluation,
    suggestCategories,
    saveCategory,
    deleteCategory,
  },
})
