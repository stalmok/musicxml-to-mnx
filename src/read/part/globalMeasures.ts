// The score's measure as each part states it and as the reader holds it while the
// parts are merged. The comparisons say whether two statements of a mark differ.

import { compareFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { Fermata, GlobalMeasure, RepeatEnd } from '../../model/score.js'
import type { ReportContext } from '../shared/collector.js'
import type { Stated } from '../shared/element.js'
import { canShareNote, compareGraceIndexes, graceIndexOf } from '../shared/places.js'
import type { PlaceInMeasure } from '../shared/places.js'
import type { GracedMark, ReadFine, ReadSign } from '../shared/unfinished.js'
import type { StatedTempo } from './measureMarks.js'

/**
 * A segno or a coda a <sound segno> or <sound coda> names. In a score that
 * draws no sign of the kind, it marks a destination for playback only, and a
 * jump that goes to one cannot be converted.
 */
export interface UndrawnSign {
  readonly kind: 'segno' | 'coda'
}

/** A segno, a coda, a Fine or a jump, by where in its measure it stands. */
export interface NavigationMark extends GracedMark {
  readonly location: Fraction
}

/**
 * A jump, named by the <sound> attribute that states it. Whether a D.C. or a
 * D.S. is al Fine or al Coda waits until the whole score is known.
 */
export interface ReadJump extends NavigationMark {
  readonly sound: 'dacapo' | 'dalsegno' | 'tocoda'
}

/** A navigation mark with the element that states it. */
export interface StatedMark<Mark extends NavigationMark> extends Stated<Mark> {
  /** Set where the mark is at the right barline, and so at the end of its measure. */
  readonly atBarline?: true
}

/** A segno or a coda, and where it is written. */
export interface StatedSign extends StatedMark<ReadSign> {
  readonly context: ReportContext
  /**
   * The signs of later parts on the measure that differ from this one. They are
   * reported once the jumps are settled, which says whether this one is converted.
   */
  readonly others: readonly StatedSign[]
}

/** The marks one part states on the score's measure. */
interface ReadMarks {
  // Stated here where it is the measure's position too, which the model leaves out.
  readonly number: NonNullable<GlobalMeasure['number']>
  // Changed once the part is read where the next measure states this one's
  // repeat sign.
  barline: NonNullable<GlobalMeasure['barline']>
  repeatEnd: NonNullable<GlobalMeasure['repeatEnd']>
  // Filled in once the part has met the ending's stop.
  ending: NonNullable<GlobalMeasure['ending']>
  readonly fermata: NonNullable<GlobalMeasure['fermata']>
  // Dropped once the part is read where its own measures contradict it.
  multimeasureRest: NonNullable<GlobalMeasure['multimeasureRest']>
}

/**
 * A score measure while the parts are merged, before jumps are settled. Each
 * mark keeps the element that states it, for the warnings about parts that
 * disagree.
 */
export type ReadGlobalMeasure = Omit<
  GlobalMeasure,
  keyof ReadMarks | UndrawnSign['kind'] | 'fine' | 'jump' | 'tempos' | 'repeatStart'
> & {
  [K in keyof ReadMarks]: Stated<ReadMarks[K]> | undefined
} & {
  readonly fine: StatedMark<ReadFine> | undefined
  readonly jump: StatedMark<ReadJump> | undefined
  readonly segno: StatedSign | undefined
  readonly coda: StatedSign | undefined
  readonly tempos: readonly StatedTempo[]
  // Set once the part is read where the measure before states the sign.
  repeatStart: boolean
}

/** A part's keys settled against the score's. */
export interface KeysAcrossParts {
  /** Where each instrument of the part flips to the enharmonic signature, if it does. */
  flips: readonly (number | undefined)[]
  /** Whether the part is in a different key from the score at a measure. */
  keyDisagreesAt: (index: number) => boolean
}

/** What differs between a part's time signature and the score's: the meter, or only the symbol. */
export type TimeDifference = 'meter' | 'symbol'

// Content equality for the marks two parts or two barlines state, one per shape.
export function sameRepeatEnd(a: RepeatEnd, b: RepeatEnd): boolean {
  return a.times === b.times
}

export function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((number, index) => number === b[index])
}

export function sameFermata(a: Fermata, b: Fermata): boolean {
  return a.symbol === b.symbol && a.pointing === b.pointing && a.placement === b.placement
}

/**
 * The order in time of two marks of a measure. It is 0 where they can be on the same
 * note, as canShareNote says.
 */
export function compareMarks(a: NavigationMark, b: NavigationMark): number {
  const place = (mark: NavigationMark): PlaceInMeasure => ({
    position: mark.location,
    ...graceIndexOf(mark),
  })
  if (canShareNote(place(a), place(b))) return 0
  return compareFractions(a.location, b.location) || compareGraceIndexes(a.graceIndex, b.graceIndex)
}

/**
 * How a segno or a coda at the point of a jump belongs to it. A segno beside
 * a D.S. and a coda beside a to-coda jump draw the jump ("D.S.", "To Coda"),
 * and are not signs it goes to. A coda beside a D.C. or a D.S. can draw its
 * "al Coda", or be the coda the score goes on to. A sign with a grace note
 * between it and its jump can also be either.
 */
export function drawingOf(
  jump: ReadJump,
  kind: UndrawnSign['kind'],
  sign: ReadSign,
): 'jump' | 'either' | undefined {
  if (compareFractions(jump.location, sign.location) !== 0) return undefined
  if (kind === 'segno' && jump.sound !== 'dalsegno') return undefined
  if (kind === 'coda' && jump.sound !== 'tocoda') return 'either'
  return compareMarks(jump, sign) === 0 ? 'jump' : 'either'
}

/** Whether two signs sit at one point with the same glyph and color. */
export function sameSign(a: ReadSign, b: ReadSign): boolean {
  return compareMarks(a, b) === 0 && a.glyph === b.glyph && a.color === b.color
}

/** Whether a second statement of a mark says nothing against the color of the first. */
export function restatesColor(
  first: { readonly color?: string | undefined },
  second: { readonly color?: string | undefined },
): boolean {
  return second.color === undefined || second.color === first.color
}
