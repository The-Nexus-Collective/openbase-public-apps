/** What a pay category rests on (C3): the job evaluation, the jobs' grade, or a pay group of a collective agreement (§ 4 (5) EntgTranspG). */
export const CATEGORY_BASES = ['evaluation', 'grade', 'agreement'] as const
export type CategoryBasis = (typeof CATEGORY_BASES)[number]
