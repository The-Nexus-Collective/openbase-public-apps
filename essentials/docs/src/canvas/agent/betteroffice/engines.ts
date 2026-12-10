// Written by fork/sync.sh in place of BetterOffice's #agents-engines; edit the script, not this file.
import * as yrs from '@betteroffice/docx/yrs';

// The browser's docx engine alone: upstream's loader also imports XLSX and PPTX.
const engine = { module: { yrs }, native: false };
export const engines = {
  load: async (_format: 'docx') => engine,
  get: (_format: 'docx') => engine,
  getIfLoaded: (_format: 'docx') => engine,
};
export async function wasmBytes(_format: 'xlsx' | 'pptx'): Promise<undefined> { return undefined; }
