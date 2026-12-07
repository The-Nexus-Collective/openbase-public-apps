const en = {
  noAccessTitle: 'No access to this page',
  noAccessHint: 'Ask the people with full access to share it with you. They see your name and your note.',
  noAccessOff: 'Workspace admins turned access requests off. Ask someone who works on the page.',
  noAccessNote: 'Note (optional)',
  noAccessAsk: 'Request access',
  noAccessSent: 'Request sent. You get access when someone shares the page with you.',
  accessRequests: 'Allow page access requests',
  accessRequestsHint: 'Members who cannot open a page may ask the people with full access to share it',
  inviteBox: 'E-mail, person or group',
  inviteBoxHint: 'Separate several e-mail addresses with commas.',
  inviteAs: 'Invite {email}',
  inviteNoMatch: 'No person or group matches. Type an e-mail address to invite someone.',
  peopleWithAccess: 'People with access',
  removeAccess: 'Remove',
  groupWord: 'Group',
  youWord: '{name} (you)',
  generalAccess: 'General access',
  learnSharing: 'Learn about sharing',
  sharingHelpTitle: 'How sharing works',
  sharingHelpPlaces: 'A page lets in everyone who may open the space or page it sits in, and the people and groups shared with it here. Pages inside it follow it. "Remove inherited access" keeps only what this page names.',
  sharingHelpLevels: 'Each person or group has one level:',
  sharingHelpEveryone: 'General access lets everyone at the workspace open this page at the level you choose, on top of what its place gives. Guests are not included.',
  sharingHelpGuests: 'Someone invited by e-mail who is not in the workspace becomes a guest: they see only the pages shared with them and what is inside.',
  sharingHelpLinks: 'A share link lets anyone who has it read the page without signing in, until you revoke it. Publishing puts a copy on the web for everyone, and search engines when you allow it.',
  publishPreview: 'Preview',
  publishPreviewEmpty: 'The page says nothing yet.',
  publishNames: 'No one is named on the published page: mentions of people and person properties are left out, and no author names or pictures are shown.',
}

export type SharingWords = typeof en

export const sharingWords = { en }
