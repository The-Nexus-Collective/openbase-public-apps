import { createWorker } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { bandData, deleteBand, saveBand } from './bands'
import { deleteCategory, evaluationData, saveCategory, saveEvaluation, saveWeights, suggestCategories } from './evaluation'
import { askSignOff, closeCycle, completeCycle, cycleApproved, cycleList, cycleRejected, deleteCycle, deleteGuideline, importRatings, launchCycle, propose, saveCycle, saveGuideline, submitWorksheet, worksheet, writeBack } from './cycles'
import { askChangeApproval, changeCandidates, changeList, requestChange, withdrawChange, writeChange } from './changes'
import { fileLetters, letterMade, makeLetters } from './letters'
import { personPositions, positions } from './positions'
import { ownBandsNightly, ownBandsOnBandAdded, ownBandsOnBandDeleted, ownBandsOnBandSaved, ownBandsOnEmployment, ownBandsOnEnd, ownBandsOnErased, ownBandsOnLeft, ownBandsOnNewSetting, ownBandsOnReduced, ownBandsOnSetting, ownBandsOnStart } from './ownbands'
import { letterTemplateOptions, previewLetter, receiptCancelled, receiptDeclined, receiptSigned, saveLetterTemplate, sendForReceipt } from './letter-templates'
import { answerGapQuestion, askGapQuestion, confirmGapReport, gapData, runGapReport, saveGapFinding, saveGapReport } from './gap'
import { deleteContribution, makeStatements, saveContribution, statementData, statementMade } from './statements'
import { forwardCouncilRequest, passOnCouncilAnswer, payList } from './council'
import { askPayInfo, draftAnswer, remindDue, requestList, sendAnswer, sendNotice, tellDelay, withdrawRequest } from './requests'
import { savePolicy, saveRangeApps, transparencyData } from './transparency'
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
    changeList,
    changeCandidates,
    requestChange,
    withdrawChange,
    writeChange,
    makeLetters,
    letterTemplateOptions,
    saveLetterTemplate,
    previewLetter,
    sendForReceipt,
    transparencyData,
    savePolicy,
    saveRangeApps,
    askPayInfo,
    tellDelay,
    forwardCouncilRequest,
    passOnCouncilAnswer,
    payList,
    statementData,
    saveContribution,
    deleteContribution,
    makeStatements,
    gapData,
    askGapQuestion,
    answerGapQuestion,
    runGapReport,
    confirmGapReport,
    saveGapReport,
    saveGapFinding,
    requestList,
    draftAnswer,
    sendAnswer,
    withdrawRequest,
    sendNotice,
    fileLetters,
    closeCycle,
    completeCycle,
    writeBack,
  },
  triggers: {
    remindDue,
    askSignOff,
    askChangeApproval,
    cycleApproved,
    cycleRejected,
    letterMade,
    statementMade,
    receiptSigned,
    receiptDeclined,
    receiptCancelled,
    ownBandsOnSetting,
    ownBandsOnNewSetting,
    ownBandsOnBandSaved,
    ownBandsOnBandAdded,
    ownBandsOnBandDeleted,
    ownBandsOnEmployment,
    ownBandsOnStart,
    ownBandsOnEnd,
    ownBandsOnErased,
    ownBandsOnReduced,
    ownBandsOnLeft,
    ownBandsNightly,
  },
})
