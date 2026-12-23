// Where the notes, events and positions of a part lie among the stretches it
// plays on one instrument each.

import { compareFractions, isZero } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { SequenceItem } from '../model/score.js'
import type { InstrumentStretch, PlayedInstruments } from './instrumentChanges.js'
import { notesIn } from './sequenceItems.js'

/** Whether a stretch starts at the start of a measure or before it. */
const opensBy = ({ measure, position, graceIndex }: InstrumentStretch, at: number): boolean =>
  measure < at || (measure === at && isZero(position) && graceIndex === undefined)

/** A mark at a point of a measure. */
interface Mark {
  readonly position: Fraction
  readonly graceIndex?: number
}

export class Stretches {
  readonly #played: PlayedInstruments
  /** The stretch each measure starts in. */
  readonly #openings: number[] = []
  /** The stretch each event is in, by its id, once ofItem has met it. */
  readonly #ofEvent = new Map<string, number>()

  constructor(played: PlayedInstruments) {
    this.#played = played
    let stretch = 0
    for (let measure = 0; measure < played.byMeasure.length; measure += 1) {
      for (let next; (next = played.stretches[stretch + 1]) && opensBy(next, measure);) stretch += 1
      this.#openings.push(stretch)
    }
  }

  /** The stretch a measure starts in. */
  opening(measure: number): number {
    return this.#openings[measure] ?? 0
  }

  /** The stretch a measure ends in. */
  closing(measure: number): number {
    return this.#lastStarted((stretch) => stretch.measure <= measure)
  }

  /** The instruments the part changes to after the start of a measure, in time. */
  within(measure: number): number[] {
    const opening = this.opening(measure)
    return Array.from({ length: this.closing(measure) - opening }, (_, index) =>
      this.instrumentOf(opening + 1 + index),
    )
  }

  /** The stretch a point of a measure stands in. The point a stretch starts at is in it. */
  at(measure: number, position: Fraction, graceIndex = 0): number {
    return this.#lastStarted((stretch) => {
      if (stretch.measure !== measure) return stretch.measure < measure
      const order = compareFractions(stretch.position, position)
      // A stretch that starts after the grace notes at a point does not hold them.
      return order < 0 || (order === 0 && (graceIndex === 0 || stretch.graceIndex === undefined))
    })
  }

  /**
   * The stretch a mark stands in. One that states no grace index is before the
   * grace notes at its point, which the instrument before can hold.
   */
  ofMark(measure: number, { position, graceIndex = Infinity }: Mark): number {
    return this.at(measure, position, graceIndex)
  }

  /**
   * The stretch an item is in, by its notes, or else by where it starts. The
   * events of the item are asked for with ofEvent after this.
   */
  ofItem(item: SequenceItem, measure: number, position: Fraction): number {
    const [note] = notesIn(item)
    const stretch = note ? this.ofNote(note.id) : this.at(measure, position)
    this.#hold(item, stretch)
    return stretch
  }

  ofNote(id: string): number {
    return this.#played.stretchOf.get(id) as number
  }

  ofEvent(id: string): number {
    return this.#ofEvent.get(id) as number
  }

  instrumentOf(stretch: number): number {
    return this.get(stretch).instrument
  }

  get(stretch: number): InstrumentStretch {
    return this.#played.stretches[stretch] as InstrumentStretch
  }

  /** The last stretch that has started. The first starts the part. */
  #lastStarted(started: (stretch: InstrumentStretch) => boolean): number {
    let last = 0
    let after = this.#played.stretches.length
    while (after - last > 1) {
      const middle = Math.floor((last + after) / 2)
      if (started(this.get(middle))) last = middle
      else after = middle
    }
    return last
  }

  #hold(item: SequenceItem, stretch: number): void {
    if (item.kind === 'event') this.#ofEvent.set(item.id, stretch)
    else if (item.kind !== 'space') for (const inner of item.content) this.#hold(inner, stretch)
  }
}
