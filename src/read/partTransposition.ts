// The instrument transposition of one part, as its measures are read.
//
// MusicXML writes one <transpose> per staff, told apart by a "number"
// attribute, and can change it at any <attributes>. MNX states one for the
// part. Each staff keeps the last one given to it, and a staff given none
// sounds as written. The pitches follow the first staff that is given one.
//
// A <transpose> inside a measure moves the notes after it in time, in every
// voice, wherever the document writes them. So the <attributes> of a measure
// are placed in time before its notes are read.
//
// A part that is not split where it changes instrument keeps the first
// transposition in force at a pitched note, in time, and reports each change.
// A part with no pitched note keeps the one its first key is converted with,
// or else the last one in force. Together, the <transpose> statements before
// that point state where the part starts, however many <attributes> they take.

import { unlessRefused } from '../errors.js'
import type { DocumentPath } from '../errors.js'
import { compareFractions, fraction } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import type { Pitch, Transposition } from '../model/score.js'
import type { XmlElement } from '../xml/parse.js'
import { child, peeking, requireChild } from '../xml/tree.js'
import { ElementReader } from './element.js'
import type { Stated } from './element.js'
import { MOST_INSTRUMENTS } from './instrumentChanges.js'
import { readAttributeInRange, readInteger, readIntegerInRange } from './numbers.js'
import { concertFifths, sameTransposition, soundingPitch, writtenFifths } from './transposition.js'

/** The most staves a part is written on. */
export const MOST_STAVES = 16

/** One <transpose>, with the staff it names, if any. */
interface StatedTransposition {
  readonly value: Transposition
  readonly staff: number | undefined
  readonly element: XmlElement
  /** Whether it is a tritone that does not say how many staff steps it moves. */
  readonly unspelled: boolean
}

/** An <attributes> that can change the transposition, and where it stands in its measure. */
export interface PlacedAttributes {
  readonly element: XmlElement
  readonly position: Fraction
  /**
   * The notes that take no time written at its point just before it, and the
   * keys before those. It does not move them.
   */
  readonly before: readonly XmlElement[]
}

/** The time in a measure from one placed <attributes> to the next. */
interface Passage {
  readonly from: Fraction
  readonly inForce: Transposition | undefined
  /** What a change of transposition here is reported at. */
  readonly statedBy: XmlElement | undefined
}

/**
 * The <transpose> statements of an <attributes>. MusicXML states the interval
 * from the written pitch to the sounding one and MNX states it the other way
 * round, so both numbers are negated.
 */
export function readTransposes(
  attributes: ElementReader,
  staves: number,
  path: DocumentPath,
): StatedTransposition[] {
  return attributes.blocks('transpose').map((found) => {
    // <chromatic> is the only one MusicXML requires. An absent <octave-change>
    // is no change, and an absent <diatonic> is worked out. <double> sounds a further octave away, which MNX's one interval
    // cannot hold beside the transposition itself, so it is reported.
    const diatonicElement = found.child('diatonic')
    const octaveElement = found.child('octave-change')
    const octaves = octaveElement ? readInteger(octaveElement, path) : 0
    const chromaticElement =
      found.child('chromatic') ?? requireChild(found.element, 'chromatic', path)
    const chromatic = readInteger(chromaticElement, path)
    const diatonic = diatonicElement ? readInteger(diatonicElement, path) : usualSteps(chromatic)

    const value: Transposition = {
      staffDistance: opposite(diatonic + 7 * octaves),
      halfSteps: opposite(chromatic + 12 * octaves),
      // Settled once the whole score is in: whether the part flips its
      // signature shows only against the key the rest of the score is in.
      keyFifthsFlipAt: undefined,
    }
    // Bounded like a clef's.
    const staff = readAttributeInRange(found.element, 'number', path, 1, staves)
    const unspelled = !diatonicElement && Math.abs(chromatic) % 12 === 6
    return { value, staff, element: found.element, unspelled }
  })
}

/**
 * How many staff steps an interval of so many half steps usually moves: one for
 * a second, two for a third. A tritone is read as a fourth.
 */
function usualSteps(halfSteps: number): number {
  return Math.sign(halfSteps) * Math.ceil((7 * Math.abs(halfSteps)) / 12 - 0.5)
}

/**
 * The same distance the other way. Zero is written without a sign, because a
 * part at concert pitch states no direction to be the opposite of.
 */
function opposite(distance: number): number {
  return distance === 0 ? 0 : -distance
}

/** A key converted before the part is fixed, with the transposition it was converted with. */
interface UnfixedKey {
  readonly transposition: Transposition | undefined
  readonly passage: number
  readonly place: WarningPlace
  readonly context: ReportContext
  readonly element: XmlElement
}

const CONCERT_PITCH: Transposition = { staffDistance: 0, halfSteps: 0, keyFifthsFlipAt: undefined }

const UNTRANSPOSED: Passage = { from: fraction(0), inForce: undefined, statedBy: undefined }

export class PartTransposition {
  /**
   * The one written out. Undefined until the part is fixed; a value of
   * undefined is concert pitch.
   */
  #fixed: { value: Transposition | undefined } | undefined
  /** The keys of the measures before this one. */
  readonly #unfixedKeys: UnfixedKey[] = []
  #keysInMeasure: UnfixedKey[] = []
  /**
   * What a <transpose> naming no staff gave. It gives every staff, including
   * any the part adds later, and clears what single staves were given before.
   */
  #every: Stated<Transposition> | undefined
  readonly #staves = new Map<number, Stated<Transposition>>()
  #staffCount = 1
  /** The passages of the measure, in time. The first starts it. */
  #passages: [Passage, ...Passage[]] = [UNTRANSPOSED]
  /** The passage of each note and key an <attributes> at its point does not move. */
  #passageOf = new Map<XmlElement, number>()
  /** The passage of the note or rest reached last, and at the end of a measure its last one. */
  #current = 0
  /** Where the first note or rest of each passage starts. */
  #reached = new Map<number, Fraction>()
  /** The first passage of the measure with a pitched note. */
  #firstPitched: number | undefined
  /** The <attributes> of the measure that a report can be about. */
  #reportable = new Set<XmlElement>()
  /** Every <transpose> the measure states, in time. */
  #stated: XmlElement[] = []
  /** Where the reports about the measure's statements go, once it is read. */
  #report: { place: WarningPlace; context: ReportContext } | undefined
  /** The measures whose change puts the part in another transposition than it is written out in. */
  readonly #changes: { place: WarningPlace; context: ReportContext; element: XmlElement }[] = []

  /**
   * The transposition at the note or rest reached last, or at the end of the
   * measure once it is settled. Undefined at concert pitch.
   */
  get inForce(): Transposition | undefined {
    return this.#passage(this.#current).inForce
  }

  /** The transposition in force at a point of the measure. */
  at(position: Fraction): Transposition | undefined {
    return this.#passage(this.#passageAt(position)).inForce
  }

  /** The transpositions the notes and rests of the measure are read in, with where each starts. */
  played(): { position: Fraction; inForce: Transposition | undefined }[] {
    return this.#passages.flatMap(({ inForce }, index) => {
      const position = this.#reached.get(index)
      return position ? [{ position, inForce }] : []
    })
  }

  /**
   * Opens a measure with every <attributes> in it that can change the
   * transposition. A statement the source has wrong counts as none here: the
   * attributes reader refuses it.
   */
  startMeasure(placed: readonly PlacedAttributes[]): void {
    this.#passages = [{ ...UNTRANSPOSED, inForce: this.inForce }]
    this.#passageOf = new Map()
    this.#current = 0
    this.#reached = new Map()
    this.#firstPitched = undefined
    this.#stated = []
    this.#reportable = new Set()
    const inTime = [...placed].sort((a, b) => compareFractions(a.position, b.position))
    for (const { element, position, before } of inTime) {
      const last = this.#passages.length - 1
      const statedBefore = this.#stated.length
      for (const kept of before) this.#passageOf.set(kept, last)
      const passage = { from: position, ...this.#take(element) }
      this.#passages.push(passage)
      const changes = !sameTransposition(passage.inForce, this.#passage(last).inForce)
      if (changes || this.#stated.length > statedBefore) this.#reportable.add(element)
    }
  }

  /**
   * Moves to a note or a rest that starts at `position`. A chord member is
   * played with the note it joins, so no move is made to it.
   */
  moveTo(position: Fraction, note: XmlElement): void {
    this.#current = this.#passageFor(note, position)
    const first = this.#reached.get(this.#current)
    if (first === undefined || compareFractions(position, first) < 0) {
      this.#reached.set(this.#current, position)
    }
  }

  /** The pitch a written note sounds, by the transposition at the note reached last. */
  sounding(written: Pitch): Pitch {
    this.#firstPitched = Math.min(this.#firstPitched ?? this.#current, this.#current)
    const inForce = this.inForce
    return inForce ? soundingPitch(written, inForce) : written
  }

  /** The key the music sounds in, from the fifths a <key> at `position` writes. */
  concertFifths(written: number, position: Fraction, key: XmlElement): number {
    const { inForce } = this.#passage(this.#passageFor(key, position))
    return inForce ? concertFifths(written, inForce) : written
  }

  /** How many staff steps the part writes a pitch above the one it sounds at the note reached last. */
  get staffDistance(): number {
    return this.inForce?.staffDistance ?? 0
  }

  /**
   * Records a <key> converted at `position`, to be checked against the
   * transposition the part is fixed in, and reported at `element`. A key after
   * the note that fixes the part is not checked.
   */
  keyConverted(
    position: Fraction,
    key: XmlElement,
    place: WarningPlace,
    context: ReportContext,
    element: XmlElement,
  ): void {
    if (this.#fixed) return
    const passage = this.#passageFor(key, position)
    const transposition = this.#passage(passage).inForce
    this.#keysInMeasure.push({ transposition, passage, place, context, element })
  }

  /** Keeps the place in the report of the measure's first <attributes> that a report can be about. */
  reserve(attributes: XmlElement, warnings: WarningCollector, context: ReportContext): void {
    if (this.#reportable.has(attributes)) {
      this.#report ??= { place: warnings.reserve(), context }
    }
  }

  /**
   * Fixes the part at its first pitched note, once the measure is read, and
   * reports what the <transpose> statements of the measure leave
   * unconvertible: a source can give each staff its own in separate
   * <attributes>. Staves transposed by different intervals are
   * reported at the <transpose> of this measure given to the first staff that
   * differs, or at the measure's first <transpose> where that staff was given
   * none here. A <transpose> that puts the part in a transposition other than
   * the one it is written out in changes instrument. The first such
   * <transpose> of the measure is kept for reportChanges, even where a later
   * one changes back.
   */
  settleMeasure(warnings: WarningCollector): void {
    const first = this.#firstPitched
    const fixedHere = !this.#fixed && first !== undefined
    this.#unfixedKeys.push(
      ...this.#keysInMeasure
        .filter(({ passage }) => !fixedHere || passage < first)
        .sort((a, b) => a.passage - b.passage),
    )
    this.#keysInMeasure = []
    if (fixedHere) this.#fix(warnings, this.#passage(first).inForce)
    this.#current = this.#passages.length - 1

    const report = this.#report
    if (report === undefined) return
    this.#report = undefined

    const change = this.#changeAfter(fixedHere ? first : 0)
    if (change !== undefined) this.#changes.push({ ...report, element: change })

    const at = this.#stated[0] ?? change
    if (at === undefined) return
    const given = this.#given()
    const differing = given.findIndex(
      (one) => !sameTransposition(one?.value ?? CONCERT_PITCH, given[0]?.value ?? CONCERT_PITCH),
    )
    if (differing === -1) return
    const named = given[differing]?.element
    warnings.addAt(
      report.place,
      'unrepresentable:per-staff-transposition',
      'The staves of this part are transposed by different intervals, and MNX states one ' +
        'for the part. The notes follow the first staff that is given one.',
      report.context,
      named !== undefined && this.#stated.includes(named) ? named : at,
    )
  }

  /** Reports the changes of instrument of a part that is not split at them. */
  reportChanges(warnings: WarningCollector): void {
    for (const { place, context, element } of this.#changes) {
      warnings.addAt(
        place,
        'unsupported:transposition-change',
        'A part changes instrument where it cannot be split: two instruments play at once, a ' +
          'tuplet, a tremolo or a group of grace notes holds notes of both, a measure repeat ' +
          `runs over the change, or the part has more than ${String(MOST_INSTRUMENTS)} ` +
          'instruments. MNX gives each instrument a part of its own, and splitting such a part ' +
          'is not converted yet. The transposition in force at the ' +
          'first pitched note is written out; the notes sound as each instrument plays them.',
        context,
        element,
      )
    }
  }

  /**
   * The transposition the part is written out in, once the whole part is
   * read. A part with no pitched note is fixed in the transposition of its
   * first key, which writes that key as the source states it.
   */
  finish(warnings: WarningCollector): Transposition | undefined {
    const [firstKey] = this.#unfixedKeys
    return this.#fix(warnings, firstKey ? firstKey.transposition : this.inForce)
  }

  /**
   * Fixes the part in `transposition`, unless it is fixed already, and gives
   * the one it is fixed in. A key converted before then with a transposition
   * that writes other fifths is written out in a key the source does not
   * state, so the first such key is reported.
   */
  #fix(
    warnings: WarningCollector,
    transposition: Transposition | undefined,
  ): Transposition | undefined {
    if (this.#fixed) return this.#fixed.value
    this.#fixed = { value: transposition }
    const fifths = writtenFifths(0, transposition)
    const differing = this.#unfixedKeys.find(
      (key) => writtenFifths(0, key.transposition) !== fifths,
    )
    this.#unfixedKeys.length = 0
    if (differing !== undefined) {
      warnings.addAt(
        differing.place,
        'unsupported:transposition-change',
        'This key is written for another instrument than the first pitched note is. MNX ' +
          'gives each instrument a part of its own, and splitting the part is not converted ' +
          "yet. The key is written out in the part's transposition, which gives it other fifths.",
        differing.context,
        differing.element,
      )
    }
    return transposition
  }

  /**
   * The first statement after `passage` that puts the part in another
   * transposition than the one before it and the one it is written out in.
   */
  #changeAfter(passage: number): XmlElement | undefined {
    const fixed = this.#fixed
    if (fixed === undefined) return undefined
    return this.#passages.find(
      ({ inForce }, index) =>
        index > passage &&
        !sameTransposition(inForce, this.#passage(index - 1).inForce) &&
        !sameTransposition(inForce, fixed.value),
    )?.statedBy
  }

  /**
   * Takes in the statements of one <attributes>, and gives the transposition
   * the notes follow after it: that of the first staff given one. A block that
   * drops a staff and states a <transpose> is read as one step. A dropped
   * staff that is added back takes the transposition every staff has.
   */
  #take(attributes: XmlElement): Omit<Passage, 'from'> {
    const { stated, resized, staves } = peeking(() => readStatements(attributes))
    if (staves !== undefined) {
      this.#staffCount = staves
      for (const staff of this.#staves.keys()) if (staff > staves) this.#staves.delete(staff)
    }
    for (const { value, staff, element } of stated) {
      this.#stated.push(element)
      if (staff === undefined) {
        this.#every = { value, element }
        this.#staves.clear()
      } else {
        this.#staves.set(staff, { value, element })
      }
    }
    const inForce = this.#given().find((one) => one !== undefined)
    return {
      inForce: inForce?.value,
      statedBy: inForce?.element ?? stated[0]?.element ?? resized,
    }
  }

  #passage(index: number): Passage {
    return this.#passages[index] ?? this.#passages[0]
  }

  /** The passage a note or a key at `position` is in. */
  #passageFor(element: XmlElement, position: Fraction): number {
    return this.#passageOf.get(element) ?? this.#passageAt(position)
  }

  /** The last passage that starts at or before `position`. */
  #passageAt(position: Fraction): number {
    let low = 0
    let high = this.#passages.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (compareFractions(this.#passage(middle).from, position) <= 0) low = middle
      else high = middle - 1
    }
    return low
  }

  /** What each staff of the part was last given, by staff number from one. */
  #given(): (Stated<Transposition> | undefined)[] {
    return Array.from(
      { length: this.#staffCount },
      (_, i) => this.#staves.get(i + 1) ?? this.#every,
    )
  }
}

/** What an <attributes> states of the transposition, less what the source has wrong. */
function readStatements(attributes: XmlElement): {
  stated: readonly StatedTransposition[]
  resized: XmlElement | undefined
  staves: number | undefined
} {
  // MusicXML allows one <staves> in an <attributes>.
  const resized = child(attributes, 'staves')
  return {
    stated:
      unlessRefused(() => readTransposes(new ElementReader(attributes), MOST_STAVES, [])) ?? [],
    resized,
    staves: resized && unlessRefused(() => readIntegerInRange(resized, [], 1, MOST_STAVES)),
  }
}
