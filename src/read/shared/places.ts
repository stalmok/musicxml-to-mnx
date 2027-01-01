// A place in the score: a measure, a position in it, and which note there. Grace
// notes take none of the measure's time, so the position alone does not tell them
// from the note they ornament.

import { compareFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'

/**
 * Which note at a position a mark is on, where grace notes stand there. A number
 * counts back from the note they ornament, as SpanStop says. A mark written before
 * all of them is 'before all'. MNX states no index for that, as for a mark where no
 * grace notes stand, so the reader settles it with settleGraceIndex.
 */
export type GraceIndex = number | 'before all'

/** A point of the part, by its measure, counted from zero. */
export interface PartPosition {
  readonly measure: number
  readonly position: Fraction
}

/** A place in a measure. It states no grace index where its voice has no grace notes. */
export interface PlaceInMeasure {
  readonly position: Fraction
  readonly graceIndex?: GraceIndex
}

/** A place in the part. The model's SpanStop is one that is settled. */
export interface Place extends PartPosition, PlaceInMeasure {}

/** The order of two points in time. Grace notes at one point are not told apart. */
export function comparePositions(one: PartPosition, other: PartPosition): number {
  return one.measure - other.measure || compareFractions(one.position, other.position)
}

/**
 * The order in time of two notes at one position. No index reads as before all the
 * grace notes, as MNX reads it.
 */
export function compareGraceIndexes(
  one: GraceIndex | undefined,
  other: GraceIndex | undefined,
): number {
  const [first, second] = [one ?? 'before all', other ?? 'before all']
  if (first === second) return 0
  if (first === 'before all') return -1
  if (second === 'before all') return 1
  return second - first
}

/**
 * Whether two marks of a measure can be on the same note. A mark with no grace index
 * is written where its voice has no grace notes, so it can be one that another voice
 * writes anywhere among its own.
 */
export function canShareNote(one: PlaceInMeasure, other: PlaceInMeasure): boolean {
  return (
    compareFractions(one.position, other.position) === 0 &&
    (one.graceIndex === undefined ||
      other.graceIndex === undefined ||
      one.graceIndex === other.graceIndex)
  )
}

/** The grace index of a place, for another object at that place. */
export function graceIndexOf<Index extends GraceIndex>({
  graceIndex,
}: {
  readonly graceIndex?: Index
}): { graceIndex?: Index } {
  return graceIndex === undefined ? {} : { graceIndex }
}

/** The grace index as the model states it, which has none before all the grace notes. */
export function settleGraceIndex(graceIndex: GraceIndex | undefined): { graceIndex?: number } {
  return graceIndex === undefined || graceIndex === 'before all' ? {} : { graceIndex }
}

/** The earlier of two points in a measure. */
export const earlier = (one: Fraction, other: Fraction): Fraction =>
  compareFractions(one, other) < 0 ? one : other

/** The later of two points in a measure. */
export const later = (one: Fraction, other: Fraction): Fraction =>
  compareFractions(one, other) > 0 ? one : other

/** Where a measure ends, which the walk ahead of the reader finds. */
export interface MeasureEnds {
  /**
   * Where the music of the measure ends. A rest or a <forward> past the barline
   * ends at the barline, however long the source makes it. Only notes make a
   * measure longer than its time signature.
   */
  readonly music: Fraction
  /**
   * Where the source's measure ends, which is as far as a rest or a <forward>
   * that starts before the barline runs.
   */
  readonly source: Fraction
}
