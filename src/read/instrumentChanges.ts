// Which instrument a part plays in each measure.
//
// MusicXML writes a player who changes instrument as one part. A new
// <transpose> or another <instrument> on the notes states the change. MNX
// gives each instrument a part of its own, so the part is split where a
// barline divides its instruments.

import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import type { Transposition } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { sameTransposition } from './transposition.js'
import { elementLoss } from './unrepresentable.js'

/** One instrument of a part. */
export interface PlayedInstrument {
  readonly transposition: Transposition | undefined
  /** The name the part list gives it, where its notes name an <instrument>. */
  readonly name: string | undefined
}

/** The instruments a part changes between. */
export interface PlayedInstruments {
  /** In the order the part first plays them. */
  readonly instruments: readonly PlayedInstrument[]
  /** The instrument each measure is played on, as its place in `instruments`. */
  readonly byMeasure: readonly number[]
}

interface PlayedNote {
  readonly transposition: Transposition | undefined
  readonly name: string | undefined
  /** What tells its <instrument> from another: the name, or the id where it has none. */
  readonly identity: string | undefined
}

interface PlayedMeasure {
  readonly notes: readonly PlayedNote[]
  /** The transposition in force at the end of the measure. */
  readonly inForce: Transposition | undefined
}

export class InstrumentChanges {
  #measures: PlayedMeasure[] = []
  #notes: PlayedNote[] = []
  #last: Pick<PlayedNote, 'name' | 'identity'> | undefined
  /** What states an instrument, reported where the part is not split by it. */
  readonly #held: { place: WarningPlace; context: ReportContext; element: XmlElement }[] = []

  /** Holds the report of an element that states an instrument until the part is read. */
  hold(element: XmlElement, warnings: WarningCollector, context: ReportContext): void {
    this.#held.push({ place: warnings.reserve(), context, element })
  }

  /**
   * Records a pitched note, with the id its <instrument> states and the name the
   * part list gives it. A note without one stays with the instrument before it.
   */
  play(
    transposition: Transposition | undefined,
    id: string | undefined,
    name: string | undefined,
  ): void {
    if (id !== undefined) this.#last = { name, identity: name ?? id }
    this.#notes.push({
      transposition,
      name: this.#last?.name,
      identity: this.#last?.identity,
    })
  }

  endMeasure(inForce: Transposition | undefined): void {
    this.#measures.push({ notes: this.#notes, inForce })
    this.#notes = []
  }

  /**
   * The instruments told apart by transposition and by <instrument>. Nothing
   * where the part plays one, or plays two in one measure.
   */
  byInstrument(): PlayedInstruments | undefined {
    const first = this.#measures
      .flatMap(({ notes }) => notes)
      .find(({ identity }) => identity !== undefined)
    return this.#played((note) =>
      note.identity === undefined
        ? { ...note, name: first?.name, identity: first?.identity }
        : note,
    )
  }

  /** The same, told apart by transposition alone. */
  byTransposition(): PlayedInstruments | undefined {
    return this.#played(({ transposition }) => ({
      transposition,
      name: undefined,
      identity: undefined,
    }))
  }

  reportHeld(warnings: WarningCollector): void {
    for (const { place, context, element } of this.#held) {
      const loss = elementLoss(element.name)
      warnings.addAt(place, loss.code, `<${element.name}> ${loss.ending}`, context, element)
    }
  }

  #played(read: (note: PlayedNote) => PlayedNote): PlayedInstruments | undefined {
    const instruments: PlayedNote[] = []
    const placeOf = (played: PlayedNote): number => {
      const known = instruments.findIndex((one) => sameInstrument(one, played))
      return known === -1 ? instruments.push(played) - 1 : known
    }

    const byNotes: (number | undefined)[] = []
    for (const { notes } of this.#measures) {
      const [place, ...others] = new Set(notes.map((note) => placeOf(read(note))))
      if (others.length > 0) return undefined
      byNotes.push(place)
    }

    // A measure without a pitched note is played on the instrument whose
    // transposition is in force: the one before it, the one after it, another
    // of the part, or one of its own. The <transpose> statements before the
    // first pitched note state what the part starts on, so those measures go
    // with that note.
    const start = byNotes.findIndex((place) => place !== undefined)
    if (start === -1) return undefined
    const following = [...byNotes]
    for (let index = following.length - 2; index >= 0; index -= 1) {
      following[index] ??= following[index + 1]
    }
    const byMeasure: number[] = []
    this.#measures.forEach(({ inForce }, index) => {
      const next = following[index]
      const before = byMeasure[index - 1]
      const reads = (place: number | undefined): place is number =>
        place !== undefined && sameTransposition(instruments[place]?.transposition, inForce)
      const place =
        (index < start ? next : byNotes[index]) ??
        [before, next, ...instruments.keys()].find(reads) ??
        placeOf({ transposition: inForce, name: undefined, identity: undefined })
      byMeasure.push(place)
    })
    return instruments.length > 1 ? { instruments, byMeasure } : undefined
  }
}

function sameInstrument(one: PlayedNote, other: PlayedNote): boolean {
  return (
    one.identity === other.identity && sameTransposition(one.transposition, other.transposition)
  )
}
