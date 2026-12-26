// Rests that fill a measure and are written before its time signature. The
// source does not say how long such a rest lasts where it is written, so a
// <backup> after it can count its length in two ways.

import {
  addFractions,
  compareFractions,
  fraction,
  isZero,
  subtractFractions,
} from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { XmlElement } from '../../xml/parse.js'

/**
 * The rests of a measure that are marked as the measure's, state no <duration>
 * and are written before the part states a time signature. Each is drawn as a
 * whole rest or states no value, so nothing before the time signature says how
 * long it lasts.
 */
export interface EarlyRests {
  readonly earlyRests: ReadonlySet<XmlElement>
}

// A bar of silence is drawn as a whole rest in any meter.
const WHOLE = fraction(1)

/**
 * Where a <backup> takes the cursor after an early rest (see EarlyRests). The
 * source can count back by the length of the measure, which the rest `lasts`, or
 * by the whole rest it is drawn as. `at` is where the cursor stands by the first.
 * The second is read where it brings the cursor to the measure start, or where
 * the length of the measure does not reach that far.
 */
export function backedUpOverRest(at: Fraction, lasts: Fraction): Fraction {
  const byDrawn = addFractions(at, subtractFractions(WHOLE, lasts))
  const isPastStart = compareFractions(at, fraction(0)) < 0
  return isZero(byDrawn) || (isPastStart && compareFractions(byDrawn, at) > 0) ? byDrawn : at
}
