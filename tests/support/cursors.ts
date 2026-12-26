// The cursor's rules are written twice: in the measure builder, and in the walk
// the reader makes ahead of a part. The positions of the first are recorded
// while a score is read, to hold the second to them.

import { compareFractions, fraction } from '../../src/fraction.js'
import type { Fraction } from '../../src/fraction.js'
import { ASSUMED_DIVISIONS } from '../../src/read/part/divisions.js'
import { walkMeasure } from '../../src/read/elements/measureWalk.js'
import { lengthOfTime } from '../../src/read/part/partSignatures.js'
import { PartTransposition } from '../../src/read/part/partTransposition.js'
import {
  MeasureSignatures,
  scoreTimesInForce,
  timesInForce,
} from '../../src/read/elements/signatures.js'
import { MeasureBuilder } from '../../src/read/measure/voices.js'
import type { XmlElement } from '../../src/xml/parse.js'
import { children, peeking } from '../../src/xml/tree.js'

/** Where a measure's cursor stands. */
export interface MeasurePositions {
  /**
   * At each note that joins no chord and each <attributes>, in document order,
   * and at the end of the measure's content.
   */
  readonly at: readonly Fraction[]
  readonly furthest: Fraction
}

/**
 * Runs `read`, and gives what it returns with the positions of the measure
 * builder's cursor in each measure it reads, one part after the other.
 */
export function recordingPositions<T>(read: () => T): { result: T; built: MeasurePositions[] } {
  const built: MeasurePositions[] = []
  let at: Fraction[] = []
  const { moveTo } = PartTransposition.prototype
  const { add } = MeasureSignatures.prototype
  const { finish } = MeasureBuilder.prototype
  PartTransposition.prototype.moveTo = function (...args) {
    at.push(args[0])
    moveTo.apply(this, args)
  }
  MeasureSignatures.prototype.add = function (...args) {
    at.push(args[1])
    add.apply(this, args)
  }
  MeasureBuilder.prototype.finish = function (...args) {
    built.push({ at: [...at, this.position()], furthest: this.furthest() })
    at = []
    return finish.apply(this, args)
  }
  try {
    return { result: read(), built }
  } finally {
    PartTransposition.prototype.moveTo = moveTo
    MeasureSignatures.prototype.add = add
    MeasureBuilder.prototype.finish = finish
  }
}

/** The builder gives a cursor before the measure start as the start. */
const inMeasure = (at: Fraction): Fraction =>
  compareFractions(at, fraction(0)) < 0 ? fraction(0) : at

/** The positions the walk ahead of the reader gives, in the same order. */
function walkedPositions(root: XmlElement): (MeasurePositions & { name: string })[] {
  const start = fraction(0)
  const parts = children(root, 'part')
  const partTimes = timesInForce(parts)
  const scoreTimes = scoreTimesInForce(partTimes.map((times) => times.map(({ stated }) => stated)))
  return parts.flatMap((part, position) => {
    let divisions = ASSUMED_DIVISIONS
    return children(part, 'measure').map((measure, index) => {
      const time = partTimes[position]?.[index]?.inForce ?? scoreTimes[index]
      const at: Fraction[] = []
      let end = start
      let furthest = start
      divisions = walkMeasure(
        measure,
        divisions,
        () => time && lengthOfTime(time),
        partTimes[position]?.[index]?.earlyRests ?? new Set(),
        (found, from, to, runTo) => {
          if (found.name === 'note' || found.name === 'attributes') {
            at.push(inMeasure(from))
          }
          end = to
          furthest = runTo
        },
      )
      at.push(inMeasure(end))
      const name = `part ${part.attributes['id'] ?? ''} measure ${String(index + 1)}`
      return { name, at, furthest }
    })
  })
}

const spelled = ({ at, furthest }: MeasurePositions): string =>
  `${at.map(({ num, den }) => `${String(num)}/${String(den)}`).join(' ')}, ` +
  `furthest ${String(furthest.num)}/${String(furthest.den)}`

/** The measures where the walk ahead of the reader gives other positions than `built`. */
export function walkDisagreements(root: XmlElement, built: readonly MeasurePositions[]): string[] {
  const walked = peeking(() => walkedPositions(root))
  if (walked.length !== built.length) {
    return [`${String(walked.length)} measures walked, ${String(built.length)} built`]
  }
  return walked.flatMap((measure, index) => {
    const own = spelled(measure)
    const other = spelled(built[index]!)
    return own === other ? [] : [`${measure.name}: walked ${own}; built ${other}`]
  })
}
