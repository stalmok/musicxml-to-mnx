// A mark the source states twice at one place: each voice restating a mark
// its staff shares, or one direction written twice over.

import { BEFORE_GRACE_NOTES } from './graceMarks.js'
import type { GracedMark } from './graceMarks.js'
import type { PartCollector, PartMeasure } from './partCollector.js'

/**
 * Writes each dynamic, octave shift and text stated twice at one place once.
 * It runs after the voices of the directions are settled, because a mark that
 * keeps its voice is not the same mark as one for another voice.
 */
export class RestatedMarks implements PartCollector {
  finish(measures: readonly PartMeasure[]): void {
    for (const { measure } of measures) {
      dropRepeats(measure.dynamics)
      dropRepeats(measure.ottavas)
      dropRepeats(measure.texts)
    }
  }
}

/**
 * Removes each mark that states what one before it in the list states. A mark
 * with no grace index is written where its voice has no grace notes, so it
 * restates one that another voice writes anywhere among its own.
 */
function dropRepeats(marks: GracedMark[]): void {
  const seen = new Map<string, GracedMark[]>()
  let kept = 0
  for (const mark of marks) {
    const { graceIndex, ...stated } = mark
    // Each kind of mark is built in one place, so its other fields come in one order.
    const key = JSON.stringify(stated)
    const alike = seen.get(key) ?? []
    const same = alike.find(
      (other) =>
        graceIndex === undefined ||
        other.graceIndex === undefined ||
        other.graceIndex === graceIndex,
    )
    if (same) {
      if (graceIndex !== undefined) same.graceIndex = graceIndex
      continue
    }
    seen.set(key, [...alike, mark])
    marks[kept] = mark
    kept += 1
  }
  marks.length = kept
  for (const mark of marks) if (mark.graceIndex === BEFORE_GRACE_NOTES) delete mark.graceIndex
}
