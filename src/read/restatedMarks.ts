// A mark the source states twice at one place: each voice restating a mark
// its staff shares, or one direction written twice over.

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

/** Removes each mark that states what one before it in the list states. */
function dropRepeats(marks: object[]): void {
  const seen = new Set<string>()
  let kept = 0
  for (const mark of marks) {
    // Each kind of mark is built in one place, so its fields come in one order.
    const key = JSON.stringify(mark)
    if (seen.has(key)) continue
    seen.add(key)
    marks[kept] = mark
    kept += 1
  }
  marks.length = kept
}
