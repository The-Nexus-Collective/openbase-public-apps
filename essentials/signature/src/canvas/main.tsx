import { mountCanvas } from '@openbase/app-sdk/canvas'
import { Fill } from './fill'
import { Prepare } from './prepare'

mountCanvas({ prepare: Prepare, fill: Fill })
