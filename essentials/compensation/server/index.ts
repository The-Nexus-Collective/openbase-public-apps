import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { bandData, deleteBand, saveBand } from './bands'
import { deleteCategory, evaluationData, saveCategory, saveEvaluation, saveWeights, suggestCategories } from './evaluation'
import { askSignOff, closeCycle, completeCycle, cycleApproved, cycleList, cycleRejected, deleteCycle, deleteGuideline, importRatings, launchCycle, propose, saveCycle, saveGuideline, submitWorksheet, worksheet, writeBack } from './cycles'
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
    cycleList,
    saveCycle,
    deleteCycle,
    saveGuideline,
    deleteGuideline,
    launchCycle,
    worksheet,
    propose,
    submitWorksheet,
    importRatings,
    closeCycle,
    completeCycle,
    writeBack,
  },
  triggers: { askSignOff, cycleApproved, cycleRejected },
})
