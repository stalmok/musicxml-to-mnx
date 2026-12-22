// Which instrument a part plays in each measure.
//
// MusicXML writes a player who changes instrument as one part. A new
// <transpose> or another <instrument> on the notes states the change. MNX
// gives each instrument a part of its own, so the part is split where a
// barline divides its instruments.

import type { HeldPlace, ReportContext, WarningCollector } from './collector.js'
import type { Transposition } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, child, trimmedText } from '../xml/tree.js'
import { parseWholeNumber } from './numbers.js'
import { sameTransposition } from './transposition.js'
import { elementLoss } from './unrepresentable.js'

/**
 * The most instruments a part is split into. The part of each instrument
 * holds every measure, so the output grows with their number.
 */
export const MOST_INSTRUMENTS = 32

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
  /** The transposition in force at its first note or rest, or at its end where it has none. */
  readonly inForce: Transposition | undefined
}

export class InstrumentChanges {
  #measures: PlayedMeasure[] = []
  #notes: PlayedNote[] = []
  /** The transposition at the measure's first note or rest, once it is reached. */
  #opening: { inForce: Transposition | undefined } | undefined
  /** The ids of the instruments the notes name. */
  readonly #named = new Set<string>()
  #last: Pick<PlayedNote, 'name' | 'identity'> | undefined
  /** What states an instrument, reported where the part is not split by it. */
  readonly #held: { at: HeldPlace; context: ReportContext; element: XmlElement }[] = []

  /** Holds the report of an element that states an instrument until the part is read. */
  hold(element: XmlElement, warnings: WarningCollector, context: ReportContext): void {
    this.#held.push({ at: warnings.hold(element), context, element })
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
    if (id !== undefined) {
      this.#last = { name, identity: name ?? id }
      this.#named.add(id)
    }
    this.#notes.push({
      transposition,
      name: this.#last?.name,
      identity: this.#last?.identity,
    })
  }

  /** Takes in a note or a rest, with the transposition it is written in. */
  reach(inForce: Transposition | undefined): void {
    this.#opening ??= { inForce }
  }

  endMeasure(inForce: Transposition | undefined): void {
    this.#measures.push({ notes: this.#notes, inForce: (this.#opening ?? { inForce }).inForce })
    this.#notes = []
    this.#opening = undefined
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

  /** Reports what the source states of its instruments and the parts of `split` do not. */
  reportHeld(split: PlayedInstruments | undefined, warnings: WarningCollector): void {
    for (const { at, context, element } of this.#held) {
      for (const lost of split ? this.#unstated(element, split) : [element]) {
        const loss = elementLoss(lost.name)
        warnings.addAt(at.place, loss.code, `<${lost.name}> ${loss.ending}`, context, lost)
      }
    }
  }

  /** What a held element says that the parts of a split part do not: all of it, or some of its children. */
  #unstated(element: XmlElement, { instruments }: PlayedInstruments): readonly XmlElement[] {
    if (element.name === 'instruments') {
      // Editors count an instrument again each time the player returns to it.
      const count = parseWholeNumber(trimmedText(element))
      const played = Math.max(instruments.length, this.#named.size)
      return count !== undefined && count <= played ? [] : [element]
    }
    if (element.name !== 'instrument-change') return []
    // MusicXML names the instrument by an id on the element. Some editors
    // write the <score-instrument> of the part list inside it instead.
    const setUp = child(element, 'score-instrument')
    const id = attribute(element, 'id') ?? (setUp && attribute(setUp, 'id'))
    if (id === undefined || !this.#named.has(id)) return [element]
    return [...element.children, ...(setUp?.children ?? [])].filter(
      ({ name }) => name !== 'score-instrument' && name !== 'instrument-name',
    )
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
      if (others.length > 0 || instruments.length > MOST_INSTRUMENTS) return undefined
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
    for (const [index, { inForce }] of this.#measures.entries()) {
      const next = following[index]
      const before = byMeasure[index - 1]
      const reads = (place: number | undefined): place is number =>
        place !== undefined && sameTransposition(instruments[place]?.transposition, inForce)
      const place =
        (index < start ? next : byNotes[index]) ??
        [before, next, ...instruments.keys()].find(reads) ??
        placeOf({ transposition: inForce, name: undefined, identity: undefined })
      if (instruments.length > MOST_INSTRUMENTS) return undefined
      byMeasure.push(place)
    }
    return instruments.length > 1 ? { instruments, byMeasure } : undefined
  }
}

function sameInstrument(one: PlayedNote, other: PlayedNote): boolean {
  return (
    one.identity === other.identity && sameTransposition(one.transposition, other.transposition)
  )
}
