// Written by fork/sync.sh in place of BetterOffice's #agents-engines; edit the script, not this file.
import * as pptx from '@betteroffice/pptx';

// The browser's pptx engine alone: upstream's loader also imports DOCX and XLSX.
const engine = { module: pptx, native: false };
export const engines = {
  load: async (_format: 'pptx') => engine,
  get: (_format: 'pptx') => engine,
  getIfLoaded: (_format: 'pptx') => engine,
};
export async function wasmBytes(_format: 'xlsx' | 'pptx'): Promise<undefined> { return undefined; }
