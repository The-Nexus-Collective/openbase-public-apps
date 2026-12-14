import '@fontsource-variable/inter'
import '@fontsource-variable/manrope'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/playfair-display'
import { mountCanvas } from '@openbase/app-sdk/canvas'
import { Pass } from './Pass'
import { Landing } from './landing'
import { Directory, Themes } from './Directory'

mountCanvas({ landing: Landing, pass: Pass, directory: Directory, themes: Themes })
