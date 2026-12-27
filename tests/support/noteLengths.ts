// How long the notes and items of a document last. Independent of the
// converter's own arithmetic.

import type { MNXNoteValue, MNXSequenceItem } from '../../src/index.js'

// How long a written note value lasts, as a fraction of a whole note.
export const BASE_LENGTHS: Record<string, number> = {
  maxima: 8,
  longa: 4,
  breve: 2,
  whole: 1,
  half: 1 / 2,
  quarter: 1 / 4,
  eighth: 1 / 8,
  '16th': 1 / 16,
  '32nd': 1 / 32,
  '64th': 1 / 64,
  '128th': 1 / 128,
  '256th': 1 / 256,
  '512th': 1 / 512,
  '1024th': 1 / 1024,
}

export function writtenLength(value: MNXNoteValue): number {
  const base = BASE_LENGTHS[value.base]
  if (base === undefined) throw new Error(`Unknown note value base: ${value.base}`)
  return base * (2 - 2 ** -(value.dots ?? 0))
}

/** The time an item takes, which can differ from its written value. */
export function sounding(item: MNXSequenceItem): number {
  if ('type' in item && item.type === 'space') return item.duration[0] / item.duration[1]
  // A grace note is squeezed in and takes no time.
  if ('type' in item && item.type === 'grace') return 0
  // A two-note tremolo takes its outer duration. Each note is written with
  // the value of the pair.
  if ('type' in item && item.type === 'tremolo') {
    return writtenLength(item.outer.duration) * item.outer.multiple
  }
  // A tuplet takes its outer, whatever it holds: MNX advances the sequence
  // cursor by outer and requires the content to fill inner. Scaling the
  // content by the ratio would repeat the converter's own arithmetic, so a
  // tuplet whose content disagrees with its ratio would never show.
  if ('type' in item && item.type === 'tuplet') {
    return writtenLength(item.outer.duration) * item.outer.multiple
  }
  return writtenLength((item as { duration: MNXNoteValue }).duration)
}
