// Where the systems of the score start. MusicXML states each break, and leaves
// the first system implicit.

import type { GlobalMeasure } from '../../model/score.js'

/** The measure each system starts at, counted from zero. */
export function systemStarts(globalMeasures: readonly GlobalMeasure[]): number[] {
  return [...globalMeasures.keys()].filter((index) => {
    const measure = globalMeasures[index]
    return index === 0 || measure?.systemBreak || measure?.pageBreak
  })
}
