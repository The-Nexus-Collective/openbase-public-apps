import { mountCanvas } from '@openbase/app-sdk/canvas'
import './fonts'
import { CardCanvas } from './card'
import { GalleryCanvas } from './gallery'
import { MailCanvas } from './mail'
import { SharedCanvas } from './shared'

mountCanvas({ card: CardCanvas, shared: SharedCanvas, gallery: GalleryCanvas, mail: MailCanvas })
