import { mountCanvas } from '@openbase/app-sdk/canvas'
import { Editor } from './editor'
import { Reader } from './reader'

mountCanvas({ editor: Editor, reader: Reader })
