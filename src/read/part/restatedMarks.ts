// A mark the source states twice at one place: each voice restating a mark
// its staff shares, or one direction written twice over.

import { takeGraceIndex } from '../shared/graceMarks.js'
import type { PartCollector, PartMeasure } from './partCollector.js'
import { canShareNote } from '../shared/places.js'
import type { ReadDynamic, ReadOttava, ReadText } from '../shared/unfinished.js'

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
 * Removes each mark that states what one before it in the list states, on a note
 * the two can share.
 */
function dropRepeats<Mark extends ReadDynamic | ReadOttava | ReadText>(marks: Mark[]): void {
  const seen = new Map<string, Mark[]>()
  let kept = 0
  for (const mark of marks) {
    const { graceIndex: _, ...stated } = mark
    // Each kind of mark is built in one place, so its other fields come in one order.
    const key = JSON.stringify(stated)
    const alike = seen.get(key) ?? []
    const same = alike.find((other) => canShareNote(other, mark))
    if (same) {
      takeGraceIndex(same, mark)
      continue
    }
    seen.set(key, [...alike, mark])
    marks[kept] = mark
    kept += 1
  }
  marks.length = kept
}
