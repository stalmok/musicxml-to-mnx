// Where a segno or a coda drawn at a barline is. One on a right barline is at the end of
// its measure, whichever voice or part runs that far.
//
// A segno or a coda can be drawn on both sides of a barline: at the end of a measure and at
// the start of the next. Where the music runs on over the barline, both mark one
// point, and MNX states one sign there.

import { compareFractions, fraction } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import { compareMarks, drawingOf, sameSign } from '../part/globalMeasures.js'
import type { Stated } from '../shared/element.js'
import type { ReadSign } from '../shared/unfinished.js'
import type {
  NavigationMark,
  ReadGlobalMeasure,
  StatedSign,
  UndrawnSign,
} from '../part/globalMeasures.js'

type SignKind = UndrawnSign['kind']

/** The sign at the end of its measure, where it is drawn on the right barline. */
function signAtEnd<Sign extends Stated<ReadSign>>(sign: Sign, end: NavigationMark): Sign {
  if (!sign.value.barlineAt) return sign
  const { graceIndex: _, ...drawing } = sign.value
  return { ...sign, value: { ...drawing, ...end } }
}

/**
 * The segnos or the codas of a measure, with each one on the right barline at the end of
 * the measure. A direction written beside that barline draws the same sign, so it is there
 * too, though its voice can end earlier.
 */
export function signsAtMeasureEnd(
  signs: readonly Stated<ReadSign>[],
  end: NavigationMark,
): Stated<ReadSign>[] {
  const barlines = signs.flatMap(({ value }) => value.barlineAt ?? [])
  return signs.map((sign) => {
    const barlineAt = barlines.find((at) => compareMarks(sign.value, at) === 0)
    return signAtEnd(barlineAt ? { ...sign, value: { ...sign.value, barlineAt } } : sign, end)
  })
}

/**
 * The measures of a part with each sign on a right barline at the end of the score's
 * measure, where the part ends before it.
 */
export function signsAtScoreEnds(
  measures: readonly ReadGlobalMeasure[],
  partEnds: readonly Fraction[],
  ends: readonly Fraction[],
): ReadGlobalMeasure[] {
  return measures.map((measure, index) => {
    const location = ends[index] as Fraction
    if (compareFractions(partEnds[index] as Fraction, location) === 0) return measure
    const { segno, coda } = measure
    return {
      ...measure,
      segno: segno && signAtEnd(segno, { location }),
      coda: coda && signAtEnd(coda, { location }),
    }
  })
}

/**
 * The measures with each sign that two of them share stated once, at the start of
 * the second. It is drawn as the first stated. `ends` holds where each measure ends.
 * Two signs stay where the second draws a jump and the first is the only one left for
 * a jump to go to.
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
      const { measure: earlier, end } = before
      const over = (kind: SignKind) =>
        drawsJump(after, kind) && !hasOther(measures, kind, index)
          ? undefined
          : signOver(earlier[kind], end, after[kind])
      const segno = over('segno')
      const coda = over('coda')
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

/** Whether the sign of a measure is the drawing of its jump, and not a sign to go to. */
function drawsJump({ jump, ...signs }: ReadGlobalMeasure, kind: SignKind): boolean {
  const sign = signs[kind]
  if (!jump || !sign) return false
  return drawingOf(jump.value, kind, sign.value) === 'jump'
}

/** Whether a sign that draws no jump stands anywhere but at the end of the measure before `opened`. */
function hasOther(measures: readonly ReadGlobalMeasure[], kind: SignKind, opened: number): boolean {
  return measures.some(
    (measure, index) =>
      index !== opened - 1 && measure[kind] !== undefined && !drawsJump(measure, kind),
  )
}

/**
 * Whether the music always goes from the end of a measure on to the next one. A
 * backward repeat, a jump or a Fine there can send the player elsewhere or stop the
 * music. One written beside the right barline is there, though the voice before it can
 * end earlier. An ending that starts the next measure is passed over on another time.
 */
function runsOn(before: ReadGlobalMeasure, end: Fraction, after: ReadGlobalMeasure): boolean {
  const barlines = [before.segno, before.coda].flatMap((sign) => sign?.value.barlineAt ?? [])
  const places = [end, ...barlines.map(({ location }) => location)]
  const atEnd = (mark: ReadGlobalMeasure['jump'] | ReadGlobalMeasure['fine']) =>
    mark !== undefined && places.some((at) => compareFractions(mark.value.location, at) === 0)
  return !before.repeatEnd && !after.ending && !atEnd(before.jump) && !atEnd(before.fine)
}

/**
 * The one sign of two at the ends of a barline, where both are there. One drawn with
 * words can be a jump the source gives no <sound>, and is not the other sign.
 */
function signOver(
  before: StatedSign | undefined,
  end: Fraction,
  after: StatedSign | undefined,
): StatedSign | undefined {
  if (!before || !after || before.value.worded || after.value.worded) return undefined
  // After the grace notes that end the first measure, and before those that open the
  // second.
  const barline: NavigationMark = { location: end, graceIndex: 0 }
  const start = { location: fraction(0), graceIndex: 'before all' } as const
  const atEnd = ({ value }: StatedSign) => compareMarks(value, barline) === 0
  if (!atEnd(before) || compareMarks(after.value, start) !== 0) return undefined

  const moved = (sign: StatedSign): StatedSign => {
    if (!atEnd(sign)) return sign
    const { barlineAt: _, ...drawing } = sign.value
    return { ...sign, value: { ...drawing, ...start } }
  }
  const [first, second] =
    before.element.offset < after.element.offset ? [moved(before), after] : [after, moved(before)]
  const others = [second, ...before.others.map(moved), ...after.others]
  return { ...first, others: others.filter(({ value }) => !sameSign(value, first.value)) }
}
