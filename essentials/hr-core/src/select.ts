/**
 * The shell's plain `Select` cannot hold an option whose value is `''`: it shows "Choose…" instead of that option's
 * label. Options such as "None", "All locations" or "Every year on this date" take this value instead, and the field's
 * state keeps `''` as before.
 */
export const EMPTY = '__none__'

/** The value to give the Select. */
export const shown = (value: string | null | undefined): string => (value ? value : EMPTY)

/** The value the Select answered, back as the field keeps it. */
export const picked = (value: string): string => (value === EMPTY ? '' : value)
