// Which instrument a part plays in each measure.
//
// MusicXML writes a player who changes instrument as one part. A new
// <transpose> or another <instrument> on the notes states the change. MNX
// gives each instrument a part of its own, so the part is split where one
// instrument stops and another starts.

import { compareFractions, fraction } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { HeldPlace, ReportContext, WarningCollector, WarningPlace } from './collector.js'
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

/** A stretch of a part played on one instrument, up to the next stretch. */
export interface InstrumentStretch {
  /** The instrument, as its place in the part's instruments. */
  readonly instrument: number
  /** Where it starts. The stretch after a grace note starts after the grace notes there. */
  readonly measure: number
  readonly position: Fraction
  readonly graceIndex?: 0
  /** Its first note, or its measure where it has none. A mark cut here is reported there. */
  readonly start: Origin
}

/** An element of the source, and the place in the report kept for it. */
interface Origin {
  readonly place: WarningPlace
  readonly context: ReportContext
  readonly element: XmlElement
}

/** The instruments a part changes between. */
export interface PlayedInstruments {
  /** In the order the part first plays them. */
  readonly instruments: readonly PlayedInstrument[]
  /** The instrument each measure starts on, as its place in `instruments`. */
  readonly byMeasure: readonly number[]
  /** In time. The first starts the part. */
  readonly stretches: readonly InstrumentStretch[]
  /** The stretch each note is in, by its id. */
  readonly stretchOf: ReadonlyMap<string, number>
}

interface PlayedNote {
  readonly transposition: Transposition | undefined
  readonly name: string | undefined
  /** What tells its <instrument> from another: the name, or the id where it has none. */
  readonly identity: string | undefined
}

/** A note as the measure walk reaches it, before it has its place in time. */
interface StruckNote {
  readonly id: string
  /** Unset for a note struck on a kit, which any instrument's part can hold. */
  readonly played: PlayedNote | undefined
  readonly origin: Origin
}

interface TimedNote extends StruckNote {
  readonly start: Fraction
  readonly end: Fraction
}

interface PlayedMeasure {
  readonly notes: readonly TimedNote[]
  /** The transposition in force at its first note or rest, or at its end where it has none. */
  readonly inForce: Transposition | undefined
  readonly origin: Origin
}

/** The notes of a measure that follow one another on one instrument. */
interface Run {
  readonly instrument: number
  readonly notes: TimedNote[]
  /** Whether grace notes of the instrument before stand where it starts. */
  readonly afterGrace: boolean
}

const isGrace = ({ start, end }: TimedNote): boolean => compareFractions(start, end) === 0

export class InstrumentChanges {
  #measures: PlayedMeasure[] = []
  #notes: TimedNote[] = []
  /** The notes of the <note> being read. */
  #struck: StruckNote[] = []
  /** The transposition at the measure's first note or rest, once it is reached. */
  #opening: { inForce: Transposition | undefined } | undefined
  /** The ids of the instruments the notes name. */
  readonly #named = new Set<string>()
  #last: Pick<PlayedNote, 'name' | 'identity'> | undefined
  #lastNote: StruckNote | undefined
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
    note: string,
    transposition: Transposition | undefined,
    id: string | undefined,
    name: string | undefined,
    element: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    if (id !== undefined) {
      this.#last = { name, identity: name ?? id }
      this.#named.add(id)
    }
    const played = { transposition, name: this.#last?.name, identity: this.#last?.identity }
    // A place is kept only where the instrument may change.
    const before = this.#lastNote
    const place =
      before?.played && sameInstrument(before.played, played)
        ? before.origin.place
        : warnings.reserve()
    this.#lastNote = { id: note, played, origin: { place, context, element } }
    this.#struck.push(this.#lastNote)
  }

  /** Records a note struck on a kit. */
  strike(
    note: string,
    element: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    const place = this.#lastNote?.origin.place ?? warnings.reserve()
    this.#struck.push({ id: note, played: undefined, origin: { place, context, element } })
  }

  /** Gives the notes recorded last the time they sound. A grace note takes none. */
  sound(start: Fraction, end: Fraction): void {
    for (const note of this.#struck) this.#notes.push({ ...note, start, end })
    this.#struck = []
  }

  /** Takes in a note or a rest, with the transposition it is written in. */
  reach(inForce: Transposition | undefined): void {
    this.#opening ??= { inForce }
  }

  endMeasure(
    inForce: Transposition | undefined,
    element: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    this.#measures.push({
      notes: this.#notes,
      inForce: (this.#opening ?? { inForce }).inForce,
      origin: { place: warnings.reserve(), context, element },
    })
    this.#notes = []
    this.#opening = undefined
  }

  /**
   * The instruments told apart by transposition and by <instrument>. Nothing
   * where the part plays one, or plays two at once.
   */
  byInstrument(): PlayedInstruments | undefined {
    const first = this.#measures
      .flatMap(({ notes }) => notes.flatMap(({ played }) => played ?? []))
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
    // An <instrument> and an <instrument-change> name the instrument by an id.
    // Some editors write the <score-instrument> of the part list inside the
    // <instrument-change> instead.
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

    const runs: Run[][] = []
    for (const { notes } of this.#measures) {
      const inMeasure = runsOf(notes, (note) => placeOf(read(note)))
      if (inMeasure === undefined || instruments.length > MOST_INSTRUMENTS) return undefined
      runs.push(inMeasure)
    }

    // A measure without a pitched note is played on the instrument whose
    // transposition is in force: the one before it, the one after it, another
    // of the part, or one of its own. The <transpose> statements before the
    // first pitched note state what the part starts on, so those measures go
    // with that note.
    const start = runs.findIndex(({ length }) => length > 0)
    if (start === -1) return undefined
    const following = runs.map(([first]) => first?.instrument)
    for (let index = following.length - 2; index >= 0; index -= 1) {
      following[index] ??= following[index + 1]
    }

    const byMeasure: number[] = []
    const stretches: InstrumentStretch[] = []
    const stretchOf = new Map<string, number>()
    for (const [index, { inForce, notes, origin }] of this.#measures.entries()) {
      const next = following[index]
      const before = stretches.at(-1)?.instrument
      const reads = (place: number | undefined): place is number =>
        place !== undefined && sameTransposition(instruments[place]?.transposition, inForce)
      const inMeasure = runs[index] ?? []
      const opening =
        (index < start ? next : inMeasure[0]?.instrument) ??
        [before, next, ...instruments.keys()].find(reads) ??
        placeOf({ transposition: inForce, name: undefined, identity: undefined })
      if (instruments.length > MOST_INSTRUMENTS) return undefined
      byMeasure.push(opening)

      const played =
        inMeasure.length > 0 ? inMeasure : [{ instrument: opening, notes, afterGrace: false }]
      played.forEach((run, place) => {
        const [first] = run.notes
        if (run.instrument !== stretches.at(-1)?.instrument) {
          stretches.push({
            instrument: run.instrument,
            measure: index,
            position: place === 0 || first === undefined ? fraction(0) : first.start,
            ...(run.afterGrace ? { graceIndex: 0 } : {}),
            start: first?.origin ?? origin,
          })
        }
        for (const { id } of run.notes) stretchOf.set(id, stretches.length - 1)
      })
    }
    return instruments.length > 1 ? { instruments, byMeasure, stretches, stretchOf } : undefined
  }
}

/**
 * The notes of a measure by the instrument that plays them, in time. Nothing
 * where a note sounds while another instrument plays. A kit note goes with the
 * pitched notes around it, and a measure with no pitched note has no run.
 */
function runsOf(
  notes: readonly TimedNote[],
  instrumentOf: (note: PlayedNote) => number,
): Run[] | undefined {
  const inTime = [...notes].sort(
    (one, other) =>
      compareFractions(one.start, other.start) ||
      Number(isGrace(other)) - Number(isGrace(one)) ||
      Number(one.played === undefined) - Number(other.played === undefined),
  )
  const runs: Run[] = []
  // The kit notes before the first pitched note, which join its run.
  const waiting: TimedNote[] = []
  let sounding = fraction(0)
  let before: TimedNote | undefined
  for (const note of inTime) {
    const run = runs.at(-1)
    const instrument = note.played ? instrumentOf(note.played) : run?.instrument
    if (instrument === undefined) {
      waiting.push(note)
    } else if (run?.instrument === instrument) {
      run.notes.push(note)
    } else {
      const afterGrace =
        before !== undefined && isGrace(before) && compareFractions(before.start, note.start) === 0
      if (run && (compareFractions(note.start, sounding) < 0 || (afterGrace && isGrace(note)))) {
        return undefined
      }
      runs.push({
        instrument,
        notes: run ? [note] : [...waiting, note],
        afterGrace: run !== undefined && afterGrace,
      })
    }
    if (compareFractions(note.end, sounding) > 0) sounding = note.end
    before = note
  }
  return runs
}

function sameInstrument(one: PlayedNote, other: PlayedNote): boolean {
  return (
    one.identity === other.identity && sameTransposition(one.transposition, other.transposition)
  )
}
