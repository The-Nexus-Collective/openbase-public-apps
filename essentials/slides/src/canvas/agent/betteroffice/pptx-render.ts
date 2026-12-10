// Written by fork/sync.sh in place of BetterOffice's pptx-render; edit the script, not this file.
// The app attaches the editor's open deck and never opens one itself, so the theme fonts and the
// faces a saved deck embeds, which upstream reads with JSZip and @betteroffice/fonts, stay empty.
export { renderPptxSlide } from '../browser';
export type PptxThemeFonts = { major: string[]; minor: string[] };
export async function pptxThemeFonts(_bytes: Uint8Array): Promise<PptxThemeFonts> { return { major: [], minor: [] }; }
export function pptxFontFaces(..._args: unknown[]): never[] { return []; }
export async function loadPptxFonts(..._args: unknown[]): Promise<{ fonts: never[]; fallbackFonts: never[] }> { return { fonts: [], fallbackFonts: [] }; }
