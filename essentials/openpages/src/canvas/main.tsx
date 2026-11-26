import { mountCanvas } from '@openbase/app-sdk/canvas'
import { ChartView } from './chart'
import { DashboardView } from './dashboard'
import { Editor } from './editor'
import { Reader } from './reader'

mountCanvas({ editor: Editor, reader: Reader, chart: ChartView, dashboard: DashboardView })
