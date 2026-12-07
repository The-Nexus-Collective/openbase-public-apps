const en = {
  unmatchedValues: 'Not matched: {n}',
  unmatchedTitle: 'Not matched in {name}',
  unmatchedPeople: 'Values that matched no one in the workspace were left out ({n}):',
  unmatchedRows: 'Values that matched no row of the linked database were left out ({n}):',
  unmatchedDone: 'Put away',
  changeIntoPeople: 'Names and e-mail addresses become the people of the workspace they match; only admins match by e-mail address. What matches no one is listed afterwards.',
  changeIntoRelation: 'Titles become links to the rows of the chosen database with the same title. What matches no row is listed afterwards.',
  membersPublishOffConfirm: "Turn off publishing for members? Members' pages come off the web, their forms stop taking answers from people outside the workspace and their share links end, at once. Admins' pages, forms and links stay. A share link on a page you may not change stays until someone who may change that page ends it.",
  membersPublishOff: 'Turn off',
}

export type DbWords = typeof en

export const dbWords = { en }
