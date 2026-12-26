// A segno or a coda drawn on both sides of a barline: at the end of a measure and at
// the start of the next. Where the music runs on over the barline, both mark one
// point, and MNX states one sign there.

import { compareFractions, fraction } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import { compareMarks, sameSign } from '../part/globalMeasures.js'
import type { NavigationMark, ReadGlobalMeasure, StatedSign } from '../part/globalMeasures.js'

/**
 * The measures with each sign that two of them share stated once, at the start of
 * the second. It is drawn as the first stated. `ends` holds where each measure ends.
 */
export function joinSignsAtBarlines(
  measures: readonly ReadGlobalMeasure[],
  ends: readonly Fraction[],
): ReadGlobalMeasure[] {
  const joined: ReadGlobalMeasure[] = []
  let before: { measure: ReadGlobalMeasure; end: Fraction } | undefined
  for (const [index, measure] of measures.entries()) {
    let after = measure
    if (before && runsOn(before.measure, before.end, after)) {
      const segno = signOver(before.measure.segno, before.end, after.segno)
      const coda = signOver(before.measure.coda, before.end, after.coda)
      after = { ...after, segno: segno ?? after.segno, coda: coda ?? after.coda }
      joined[index - 1] = {
        ...before.measure,
        segno: segno ? undefined : before.measure.segno,
        coda: coda ? undefined : before.measure.coda,
      }
    }
    joined.push(after)
    before = { measure: after, end: ends[index] as Fraction }
  }
  return joined
}

/**
 * Whether the music always goes from the end of a measure on to the next one. A
 * backward repeat, a jump or a Fine there can send the player elsewhere or stop the
 * music. An ending that starts the next measure is passed over on another time.
 */
function runsOn(before: ReadGlobalMeasure, end: Fraction, after: ReadGlobalMeasure): boolean {
  const atEnd = (mark: ReadGlobalMeasure['jump'] | ReadGlobalMeasure['fine']) =>
    mark !== undefined && compareFractions(mark.value.location, end) === 0
  return !before.repeatEnd && !after.ending && !atEnd(before.jump) && !atEnd(before.fine)
}

/** The one sign of two at the ends of a barline, where both are there. */
function signOver(
  before: StatedSign | undefined,
  end: Fraction,
  after: StatedSign | undefined,
): StatedSign | undefined {
  if (!before || !after) return undefined
  // After the grace notes that end the first measure, and before those that open the
  // second.
  const barline: NavigationMark = { location: end, graceIndex: 0 }
  const start = { location: fraction(0), graceIndex: 'before all' } as const
  const atEnd = ({ value }: StatedSign) => compareMarks(value, barline) === 0
  if (!atEnd(before) || compareMarks(after.value, start) !== 0) return undefined

  const moved = (sign: StatedSign): StatedSign =>
    atEnd(sign) ? { ...sign, value: { ...sign.value, ...start } } : sign
  const [first, second] =
    before.element.offset < after.element.offset ? [moved(before), after] : [after, moved(before)]
  const others = [second, ...before.others.map(moved), ...after.others]
  return { ...first, others: others.filter(({ value }) => !sameSign(value, first.value)) }
}
