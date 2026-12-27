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
import type { GracedMark } from '../shared/unfinished.js'
import type {
  NavigationMark,
  ReadGlobalMeasure,
  StatedMark,
  StatedSign,
  UndrawnSign,
} from '../part/globalMeasures.js'

type SignKind = UndrawnSign['kind']

/** The mark at the end of its measure. */
function atEnd<Mark extends NavigationMark>(
  mark: StatedMark<Mark>,
  end: NavigationMark,
): StatedMark<Mark> {
  const { graceIndex: _, ...drawing } = mark.value
  return { ...mark, value: { ...drawing, ...end } as Mark, atBarline: true }
}

/**
 * The marks of a measure that are at its right barline, where that barline draws a segno or
 * a coda. They are the signs on the barline, and each mark written beside it with no note,
 * <backup> or <forward> between the two. The voice written last can end before the measure
 * does, so where the cursor stands does not say it.
 */
export class MarksAtBarline {
  #beside: GracedMark[] = []
  #drawsSign = false
  readonly #atBarline = new Set<GracedMark>()

  add(marks: readonly GracedMark[]): void {
    this.#beside.push(...marks)
  }

  /** Takes in that the right barline draws a sign where the cursor stands. */
  drawSign(): void {
    this.#drawsSign = true
  }

  /** Takes in that the cursor moves, or that the measure ends. */
  move(): void {
    if (this.#drawsSign) for (const mark of this.#beside) this.#atBarline.add(mark)
    this.#beside = []
    this.#drawsSign = false
  }

  /** The marks, with each one at the barline at the `end` of the measure. */
  settle<Mark extends NavigationMark>(
    marks: readonly Stated<Mark>[],
    end: NavigationMark,
  ): StatedMark<Mark>[] {
    return marks.map((mark) => (this.#atBarline.has(mark.value) ? atEnd(mark, end) : mark))
  }
}

/**
 * The measures of a part with each mark at a right barline at the end of the score's
 * measure, where the part ends before it.
 */
export function marksAtScoreEnds(
  measures: readonly ReadGlobalMeasure[],
  partEnds: readonly Fraction[],
  ends: readonly Fraction[],
): ReadGlobalMeasure[] {
  return measures.map((measure, index) => {
    const location = ends[index] as Fraction
    if (compareFractions(partEnds[index] as Fraction, location) === 0) return measure
    const moved = <Mark extends NavigationMark>(mark: StatedMark<Mark> | undefined) =>
      mark?.atBarline ? atEnd(mark, { location }) : mark
    const sign = (each: StatedSign | undefined) => each && { ...each, ...moved(each) }
    return {
      ...measure,
      segno: sign(measure.segno),
      coda: sign(measure.coda),
      fine: moved(measure.fine),
      jump: moved(measure.jump),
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
 * music. An ending that starts the next measure is passed over on another time.
 */
function runsOn(before: ReadGlobalMeasure, end: Fraction, after: ReadGlobalMeasure): boolean {
  const atEnd = (mark: ReadGlobalMeasure['jump'] | ReadGlobalMeasure['fine']) =>
    mark !== undefined && compareFractions(mark.value.location, end) === 0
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

  const moved = (sign: StatedSign): StatedSign =>
    atEnd(sign) ? { ...sign, value: { ...sign.value, ...start } } : sign
  const [first, second] =
    before.element.offset < after.element.offset ? [moved(before), after] : [after, moved(before)]
  const others = [second, ...before.others.map(moved), ...after.others]
  return { ...first, others: others.filter(({ value }) => !sameSign(value, first.value)) }
}
