import { describe } from 'vitest'
import { createTestClient, isOpenBaseTestRun } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { vaultScenarios } from './scenarios'

describe.skipIf(!isOpenBaseTestRun())('vault acceptance scenarios', () => {
  vaultScenarios((as) => createTestClient(app, { as }))
})
