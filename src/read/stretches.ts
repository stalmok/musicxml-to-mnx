// Where the notes, events and positions of a part lie among the stretches it
// plays on one instrument each.

import { compareFractions, isZero } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { SequenceItem } from '../model/score.js'
import type { InstrumentStretch, PlayedInstruments } from './instrumentChanges.js'
import { notesIn } from './sequenceItems.js'

const opensMeasure = ({ position, graceIndex }: InstrumentStretch): boolean =>
  isZero(position) && graceIndex === undefined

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
      stretch = this.#openings.length === 0 ? 0 : this.#last(measure - 1, stretch)
      const next = played.stretches[stretch + 1]
      if (next?.measure === measure && opensMeasure(next)) stretch += 1
      this.#openings.push(stretch)
    }
  }

  /** The stretch a measure starts in. */
  opening(measure: number): number {
    return this.#openings[measure] ?? 0
  }

  /** The stretch a measure ends in. */
  closing(measure: number): number {
    return this.#last(measure, this.opening(measure))
  }

  /**
   * The stretch a point of a measure stands in. The point a stretch starts at
   * is in it, except the grace notes there that it starts after.
   */
  at(measure: number, position: Fraction, graceIndex = 0): number {
    return this.#last(
      measure,
      this.opening(measure),
      (next) =>
        compareFractions(next.position, position) < 0 ||
        (compareFractions(next.position, position) === 0 &&
          (next.graceIndex === undefined || graceIndex === 0)),
    )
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

  /** The last stretch that starts in the measure, of those that have started. */
  #last(
    measure: number,
    from: number,
    started: (stretch: InstrumentStretch) => boolean = () => true,
  ): number {
    const { stretches } = this.#played
    let last = from
    for (;;) {
      const next = stretches[last + 1]
      if (next?.measure !== measure || !started(next)) return last
      last += 1
    }
  }

  #hold(item: SequenceItem, stretch: number): void {
    if (item.kind === 'event') this.#ofEvent.set(item.id, stretch)
    else if (item.kind !== 'space') for (const inner of item.content) this.#hold(inner, stretch)
  }
}
