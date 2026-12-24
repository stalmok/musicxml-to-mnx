// The marks the directions of a part state, by the measure each is drawn in.
// An <offset> can carry a mark out of the measure it is written in, into one
// that is read already or is still to come.

import { addFractions, compareFractions, fraction, subtractFractions } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { Dynamic, MeasureText, Tempo } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import type { ReportContext, WarningPlace } from './collector.js'
import type { Stated } from './element.js'

/** A <sound tempo> waiting on the score to say whether it echoes a mark. */
export interface SoundTempo {
  position: Fraction
  /**
   * Quarter notes per minute, which is what MusicXML's tempo attribute
   * counts. Absent where the attribute states no number. No mark is the echo
   * of an absent, zero or negative tempo, because every mark states a
   * positive one.
   */
  bpm: number | undefined
  element: XmlElement
  /** Where the <sound> is written, which can be another measure than it plays in. */
  context: ReportContext
  /**
   * The place kept in the report for the decision. The decision is made
   * once every part is read, and reporting it there would put it after every
   * loss read since; this holds its spot where the <sound> is written.
   */
  place: WarningPlace
}

/** A tempo mark, and where it is written, which can be another measure than it is drawn in. */
export interface StatedTempo extends Stated<Tempo> {
  readonly context: ReportContext
}

/** The marks of one measure. */
export interface Marks {
  readonly dynamics: Dynamic[]
  readonly texts: MeasureText[]
  readonly tempos: StatedTempo[]
  /**
   * Every <sound tempo>, waiting on the score's marks to say whether each one
   * echoes a mark or stands alone.
   */
  readonly soundTempos: SoundTempo[]
}

/** A point of the part, by its measure, counted from zero. */
export interface PartPosition {
  readonly measure: number
  readonly position: Fraction
}

/**
 * How many measures an <offset> can carry a mark. An editor draws a mark a
 * measure or two from where it writes it. Some write an offset of many
 * measures that the mark is not drawn by.
 */
export const FARTHEST_OFFSET = 2

export class MeasureMarks {
  readonly #marks: Marks[] = []
  /** The length of each measure by its time signature, where one is in force. */
  readonly #signatures: readonly (Fraction | undefined)[]
  /** How long each pickup lasts, by its measure, asked for where an offset needs it. */
  readonly #pickups: () => ReadonlyMap<number, Fraction>
  /** The measures that start a system after the first. */
  readonly #systems: ReadonlySet<number>
  /** The length of each measure read so far. */
  readonly #lengths: Fraction[] = []

  constructor(
    signatures: readonly (Fraction | undefined)[],
    pickups: () => ReadonlyMap<number, Fraction>,
    systems: ReadonlySet<number>,
  ) {
    this.#signatures = signatures
    this.#pickups = pickups
    this.#systems = systems
  }

  of(measure: number): Marks {
    return (this.#marks[measure] ??= { dynamics: [], texts: [], tempos: [], soundTempos: [] })
  }

  endMeasure(length: Fraction): void {
    this.#lengths.push(length)
  }

  /**
   * The measure a point stands in, which is given by the measure being read and
   * can lie before or after it. A barline is the end of the measure before it.
   * A measure not read yet is as long as its time signature, or as a pickup's
   * notes, and one with no time signature in force has no end that is known.
   */
  reach({
    measure,
    position,
  }: PartPosition): PartPosition | 'too far' | 'over a break' | 'past the end' {
    let at = measure
    let rest = position
    while (compareFractions(rest, fraction(0)) < 0) {
      at -= 1
      const length = this.#lengths[at]
      if (length === undefined || measure - at > FARTHEST_OFFSET) return 'too far'
      if (this.#systems.has(at + 1)) return 'over a break'
      rest = addFractions(rest, length)
    }
    for (let length; (length = this.#metered(at)) && compareFractions(rest, length) > 0;) {
      at += 1
      if (at - measure > FARTHEST_OFFSET) return 'too far'
      if (at === this.#signatures.length) return 'past the end'
      if (this.#systems.has(at)) return 'over a break'
      rest = subtractFractions(rest, length)
    }
    return { measure: at, position: rest }
  }

  /** How long a measure with a time signature in force lasts. */
  #metered(measure: number): Fraction | undefined {
    const signature = this.#signatures[measure]
    const pickup = this.#pickups().get(measure)
    // A measure rest of another voice can follow the notes with no <backup>.
    return signature && pickup && compareFractions(pickup, signature) < 0 ? pickup : signature
  }
}
