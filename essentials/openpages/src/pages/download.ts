import { notify, saveToDevice } from '@openbase/app-sdk/ui'

export async function downloadFile(file: { id: string; name?: string }, words: { downloadReady: string; downloadFile: string }): Promise<void> {
  if (await saveToDevice(file)) return
  if ((await notify({ message: words.downloadReady, action: words.downloadFile })) === 'action') await saveToDevice(file)
}
