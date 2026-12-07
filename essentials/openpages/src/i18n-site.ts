const en = {
  siteIcon: 'Site icon',
  siteIconHint: 'The small picture browsers show in the tab of every published page: a PNG, ICO, GIF, JPEG or WebP picture of up to 1 MB.',
  searchSite: 'Search this site',
  searchSiteNone: 'No published page matches',
  exportWorkspace: 'Export the whole workspace',
  exportWorkspaceHint: 'Every page you may read, in every space, with databases as CSV and the pictures and files the pages show. Spaces that may not be exported are left out. It runs in the background, up to 5,000 pages.',
  exportWorkspaceStart: 'Start the export',
  exportWorkspaceRunning: 'Exporting… {done} of {total} pages',
  exportWorkspaceDone: '{total} pages exported on {date}',
  exportWorkspaceCut: 'There were more pages than one export holds; the first 5,000 were exported.',
  exportWorkspaceFailed: 'The export stopped: {error}',
  exportWorkspaceSave: 'Save',
  exportWorkspaceTitle: 'Save the workspace export',
  exportWorkspaceAgain: 'Export again',
}

export type SiteWords = typeof en

export const siteWords = { en }
