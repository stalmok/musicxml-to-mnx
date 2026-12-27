// Writes where something stands: at a point of its measure, or at a point of
// a measure it names by id.

import { isZero } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import { countedId } from '../ids.js'
import type { SpanStop } from '../model/score.js'
import type { MNXMeasureRhythmicPosition, MNXRhythmicPosition } from '../types/mnx.js'

/**
 * The measure ids. MNX states a measure's id on the global measure, and a
 * multi-measure rest, a system, a hairpin or an octave shift points at it.
 * Asking for an id with `of` marks it, and the global block writes only the
 * marked ids.
 */
export class MeasureNames {
  readonly #named = new Set<number>()

  /** What a measure at this index goes under, named or not. */
  #id(index: number): string {
    return countedId('measure', index + 1)
  }

  /** The id of the measure at this index, which is written out for it. */
  of(index: number): string {
    this.#named.add(index)
    return this.#id(index)
  }

  /** The id to write on this measure, where anything named it. It does not
   * add to the record, so the global block must be written last. */
  written(index: number): string | undefined {
    return this.#named.has(index) ? this.#id(index) : undefined
  }
}

/** Whether a mark is at the start of its measure, before any grace notes, where it needs no position. */
export function opensMeasure({
  position,
  graceIndex,
}: {
  position: Fraction
  graceIndex?: number
}) {
  return isZero(position) && graceIndex === undefined
}

export function writePosition(position: Fraction, graceIndex?: number): MNXRhythmicPosition {
  return {
    fraction: [position.num, position.den],
    ...(graceIndex !== undefined ? { graceIndex } : {}),
  }
}

export function writeMeasurePosition(
  names: MeasureNames,
  end: SpanStop,
): MNXMeasureRhythmicPosition {
  const measure = names.of(end.measure)

  return {
    measure,
    position: writePosition(end.position, end.graceIndex),
  }
}
