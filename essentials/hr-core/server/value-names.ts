import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { type NamedContract, valueNames } from '../shared/value-names'

/**
 * The `names` action of every contract whose fields take a fixed list of
 * values (OPEN-267 #32): HR Core's own names for them in every language it
 * speaks, so the apps reading HR Core show HR Core's words instead of
 * translating the values again. Not personal data: the same for everyone.
 */
function namesOf(contract: NamedContract) {
  return defineAction(
    app,
    {
      description: `HR Core's names for the values of the enum fields of ${contract} in every language it speaks: \`fields\` maps each field to its values and each value to its names by language tag. The same for every caller.`,
      effect: 'read',
      api: true,
      input: {},
    },
    async () => valueNames(contract),
  )
}

export const employmentNames = namesOf('employment@1')
export const teamNames = namesOf('team@1')
export const legalEntityNames = namesOf('legal-entity@1')
export const workingTimeNames = namesOf('working-time@1')
export const orgAssignmentNames = namesOf('org-assignment@1')
export const compensationNames = namesOf('compensation@1')
export const payComponentNames = namesOf('pay-component@1')
export const personalDetailsNames = namesOf('personal-details@1')
export const genderFiguresNames = namesOf('gender-figures@1')
