// Turning a measured length of time back into a written note value.
//
// MusicXML states a note's length twice: once as what is drawn (<type> plus
// <dot>s) and once as elapsed time (<duration>, counted in <divisions>).
// Usually only the first is needed, but a whole-measure rest is written with
// no <type>, so its value has to be recovered from the second.

import { compareFractions, fraction, multiplyFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { NoteValue, NoteValueBase } from '../../model/score.js'
import { entriesOf } from './tables.js'

// Every note value, as a fraction of a whole note. Exported for the
// conformance test, which checks it against the vendored schema: the values
// MNX names, and that each lasts a power of two of a whole note.
export const BASE_VALUES: Record<NoteValueBase, Fraction> = {
  maxima: fraction(8),
  longa: fraction(4),
  breve: fraction(2),
  whole: fraction(1),
  half: fraction(1, 2),
  quarter: fraction(1, 4),
  eighth: fraction(1, 8),
  '16th': fraction(1, 16),
  '32nd': fraction(1, 32),
  '64th': fraction(1, 64),
  '128th': fraction(1, 128),
  '256th': fraction(1, 256),
  '512th': fraction(1, 512),
  '1024th': fraction(1, 1024),
}

// Beyond three, dots stop appearing in real music.
const MAX_DOTS = 3

/** How long a note value lasts, as a fraction of a whole note. */
export function lengthOf(value: NoteValue): Fraction {
  return multiplyFractions(
    BASE_VALUES[value.base],
    fraction(2 ** (value.dots + 1) - 1, 2 ** value.dots),
  )
}

/**
 * How long a note lasts in its measure: the <duration> it states, or else the
 * measure where it is a rest filling it, or else its written value as the
 * tuplets and the two-note tremolo around it scale it by `factor`.
 */
export function noteLength(
  duration: Fraction | undefined,
  measure: Fraction | undefined,
  written: NoteValue,
  factor: Fraction,
): Fraction
export function noteLength(
  duration: Fraction | undefined,
  measure: Fraction | undefined,
  written: NoteValue | undefined,
  factor: Fraction,
): Fraction | undefined
export function noteLength(
  duration: Fraction | undefined,
  measure: Fraction | undefined,
  written: NoteValue | undefined,
  factor: Fraction,
): Fraction | undefined {
  return duration ?? measure ?? (written && multiplyFractions(lengthOf(written), factor))
}

/** How a note value reads in a sentence, for example "a double-dotted half". */
export function describeValue(value: NoteValue): string {
  const prefix = ['', 'dotted ', 'double-dotted ', 'triple-dotted '][value.dots]
  // Past three dots there is no word, so the count is stated.
  if (prefix === undefined) return `a ${value.base} with ${String(value.dots)} dots`

  const name = `${prefix}${value.base}`
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`
}

/** How a length reads in a sentence, named as a note value where one fits. */
export function describeLength(duration: Fraction): string {
  const value = noteValueOf(duration)
  if (value) return describeValue(value)
  return `${String(duration.num)}/${String(duration.den)} of a whole note`
}

/**
 * The note value that lasts this long, or undefined when no written value
 * does. A duration of 1/12 of a whole note is a triplet eighth, which needs a
 * tuplet, not a note value.
 */
export function noteValueOf(duration: Fraction): NoteValue | undefined {
  if (compareFractions(duration, fraction(0)) <= 0) return undefined

  for (const [base, value] of entriesOf(BASE_VALUES)) {
    for (let dots = 0; dots <= MAX_DOTS; dots++) {
      // Each dot adds half of what came before, so n dots multiply the value
      // by (2^(n+1) - 1) / 2^n.
      const dotted = multiplyFractions(value, fraction(2 ** (dots + 1) - 1, 2 ** dots))
      if (compareFractions(dotted, duration) === 0) return { base, dots }
    }
  }
  return undefined
}
