import { mountCanvas } from '@openbase/app-sdk/canvas'
import { ActivationSheet } from './activation-sheet'
import { OrgChart } from './chart'

mountCanvas({ orgChart: OrgChart, activationSheet: ActivationSheet })
