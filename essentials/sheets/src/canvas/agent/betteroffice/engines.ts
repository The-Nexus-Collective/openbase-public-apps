// Written by fork/sync.sh in place of BetterOffice's #agents-engines; edit the script, not this file.
import * as xlsx from '@betteroffice/xlsx';

// The browser's xlsx engine alone: upstream's loader also imports DOCX and PPTX.
const engine = { module: xlsx, native: false };
export const engines = {
  load: async (_format: 'xlsx') => engine,
  get: (_format: 'xlsx') => engine,
  getIfLoaded: (_format: 'xlsx') => engine,
};
export async function wasmBytes(_format: 'xlsx' | 'pptx'): Promise<undefined> { return undefined; }
