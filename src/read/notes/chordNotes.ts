// The notes of a chord, collected before any of them is read, and the rule that
// merges what they state.
//
// MNX states a chord as one event. MusicXML writes a <note> for each of its
// notes, and any of them can state what belongs to the whole chord. A source may
// leave it off the chord's first note, or state two that differ.
//
// - Stem, written value, slash of a grace note: the first one stated.
// - Beam: the first one stated at each level.
// - Mark, fermata, tremolo: the one the first note states. The n-th of a kind
//   on a later note is compared with the n-th on the first.
// - Tuplet marker: each type and number counts once. A start is the one the
//   first note states, because the bracket opens before the chord is placed. A
//   stop counts on any note, and the stops of the chord are read together.
// - Slur: each type and number counts once, on any note. It is drawn as the
//   first note that states it says. What the others state another way, or what
//   MNX cannot state, is reported once for the chord.
// - Lyric: each verse once. See readLyrics.
// - Ratio: the first note's. See reportChordMemberRatio.
// - Arpeggio: gathered from all the notes. See Arpeggios.
// - Tie, slide, tablature, staff, notehead, accidental: each note states its own.

import type { DocumentPath } from '../../errors.js'
import type { NoteValue } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, peekAttribute, trimmedText } from '../../xml/tree.js'
import { isBeamValue, MOST_BEAM_LEVELS, reportFan } from '../notation/beams.js'
import { describeValue } from '../shared/duration.js'
import { ElementReader } from '../shared/element.js'
import {
  readEventNotations,
  readStopRecord,
  reportDisagreement,
  reportSecondMark,
  statesSame,
  writtenFor,
} from '../notation/eventNotations.js'
import type { EventNotation } from '../notation/eventNotations.js'
import { parseWholeNumber } from '../shared/numbers.js'
import { writtenValueOf } from './writtenValues.js'
import type { ReadingContext } from '../shared/readingContext.js'

/** One note of a chord. A note that no other joins is a chord of one. */
export interface ChordNote {
  readonly element: ElementReader
  readonly notations: readonly ElementReader[]
  /** The notations the note writes on its event. */
  readonly eventNotations: readonly EventNotation[]
  readonly chord: Chord
}

/**
 * The notes of a measure, each with the chord it is in. A note joins the last
 * note written before it, whatever stands between the two.
 */
export function chordNotesOf(measure: XmlElement): ReadonlyMap<XmlElement, ChordNote> {
  const notes = new Map<XmlElement, ChordNote>()
  let chord: Chord | undefined
  for (const found of measure.children) {
    if (found.name !== 'note') continue
    if (chord && joinsChord(found)) notes.set(found, chord.add(found))
    else {
      chord = new Chord(found)
      notes.set(found, chord.first)
    }
  }
  return notes
}

/** Whether a note joins the chord of the note before it. */
function joinsChord(note: XmlElement): boolean {
  return note.children.some(({ name }) => name === 'chord')
}

/**
 * What tells the statements of one kind apart on a chord. Two notes that state
 * the same name state the same thing, which the chord has once.
 */
const NAMES = {
  stem: () => '',
  beam: (beam: XmlElement) => String(beamLevelOf(beam)),
  tuplet: numbered,
  slur: numbered,
}

/** The type and the number of a tuplet marker or a slur, which is 1 where it states none. */
function numbered(found: XmlElement): string {
  return JSON.stringify([peekAttribute(found, 'type'), peekAttribute(found, 'number') ?? '1'])
}

type NamedKind = keyof typeof NAMES

/** The notes of a chord, in the order they are written. */
export class Chord {
  readonly #notes: ChordNote[] = []
  /** The note the others join. */
  readonly first: ChordNote

  constructor(first: XmlElement) {
    this.first = this.add(first)
  }

  add(found: XmlElement): ChordNote {
    const element = new ElementReader(found)
    const notations = element.blocks('notations')
    const eventNotations = readEventNotations(notations)
    const note = { element, notations, eventNotations, chord: this }
    this.#notes.push(note)
    return note
  }

  /** The <stem> of the chord. */
  stem(): XmlElement | undefined {
    return this.#counted('stem')[0]
  }

  /** The beams of the chord. */
  beams(): readonly XmlElement[] {
    return this.#counted('beam')
  }

  /** The tuplet markers of the chord, each with the note it is on. */
  tupletMarkers(): readonly { marker: XmlElement; on: ChordNote }[] {
    return this.#notes.flatMap((note) =>
      this.#countedOn(note, 'tuplet').map((marker) => ({ marker, on: note })),
    )
  }

  /** Whether `note` is the last of the chord. */
  endsWith(note: ChordNote): boolean {
    return this.#notes.at(-1)?.element === note.element
  }

  /**
   * The written value of the chord. A chord is a grace chord or a full one as
   * its first note is, and a note of the other sort states no value for it.
   */
  value(path: DocumentPath): NoteValue | undefined {
    const alike = this.#notes.filter((note) => isGrace(note) === isGrace(this.first))
    const typed = alike.findIndex((note) => stated(note, 'type').length > 0)
    const [type] = alike.flatMap((note) => stated(note, 'type'))
    // The dots of a note before the one that states the type are dots of the chord.
    const dots = alike.slice(0, typed + 1).map((note) => stated(note, 'dot').length)
    return writtenValueOf(type, dots.find((count) => count > 0) ?? 0, path)
  }

  /** The slash a grace chord states. */
  slash(): string | undefined {
    if (!isGrace(this.first)) return undefined
    return this.#notes.map(slashOf).find((slash) => slash !== undefined)
  }

  /**
   * What the notes before `note` state under the name of `found`, which is on
   * `note`. Two on one note are two, even with one name. A slur is the exception: a
   * later note that writes one twice repeats it.
   */
  earlier(kind: NamedKind, found: XmlElement, note: ChordNote): readonly XmlElement[] {
    const name = NAMES[kind](found)
    const at = this.#notes.findIndex(({ element }) => element === note.element)
    const before = this.#notes.slice(0, at).flatMap((one) => stated(one, kind))
    if (kind === 'slur' && at > 0) {
      const own = stated(note, kind)
      before.push(...own.slice(0, own.indexOf(found)))
    }
    return before.filter((one) => NAMES[kind](one) === name)
  }

  /** The statements of a kind that no note before states. */
  #counted(kind: NamedKind): readonly XmlElement[] {
    return this.#notes.flatMap((note) => this.#countedOn(note, kind))
  }

  #countedOn(note: ChordNote, kind: NamedKind): readonly XmlElement[] {
    return stated(note, kind).filter((found) => this.earlier(kind, found, note).length === 0)
  }
}

/** The elements of a name on a note, not recorded as read. The note's own reader reads them. */
function stated({ element, notations }: ChordNote, name: string): readonly XmlElement[] {
  return [element, ...notations].flatMap((holder) =>
    holder.element.children.filter((found) => found.name === name),
  )
}

const isGrace = (note: ChordNote): boolean => stated(note, 'grace').length > 0

/** MusicXML allows one <grace> in a <note>. */
function slashOf(note: ChordNote): string | undefined {
  const [grace] = stated(note, 'grace')
  return grace && peekAttribute(grace, 'slash')
}

/** A level that is not a number is compared as written. */
function beamLevelOf(beam: XmlElement): number | string {
  const level = peekAttribute(beam, 'number') ?? '1'
  return parseWholeNumber(level) ?? level
}

/**
 * Whether a <beam> draws a beam. One at a level or of a text that MusicXML
 * does not define draws none.
 */
function drawsBeam(beam: XmlElement): boolean {
  const level = beamLevelOf(beam)
  return (
    typeof level === 'number' &&
    level >= 1 &&
    level <= MOST_BEAM_LEVELS &&
    isBeamValue(trimmedText(beam))
  )
}

/** Whether a note before states the value an attribute of `found` has. */
export function restates(found: XmlElement, name: string, before: readonly XmlElement[]): boolean {
  return before.some((one) => peekAttribute(one, name) === peekAttribute(found, name))
}

/**
 * Reads the attributes of `found` that a note before states with the same value.
 * The others stay unread, which is what reports them.
 */
export function readRestatedAttributes(found: XmlElement, before: readonly XmlElement[]): void {
  for (const name of Object.keys(found.attributes)) {
    if (restates(found, name, before)) attribute(found, name)
  }
}

/**
 * Reads the fan of a later note's <beam>, and reports it as it is reported on
 * the first note. `before` is the <beam> at its level on the notes before it.
 */
function readFan(beam: XmlElement, before: readonly XmlElement[], context: ReadingContext): void {
  const [own] = before
  // Another marker than the chord's own is not used, and nor is its fan.
  const used = before.filter((one) => trimmedText(one) === trimmedText(beam))
  if (own && used.includes(own) && drawsBeam(beam) && !restates(beam, 'fan', used)) {
    reportFan(beam, context)
  }
  // Read here, so the fan of a marker that draws no beam is not reported apart from it.
  attribute(beam, 'fan')
}

/**
 * Reads the stem, the beams and the written value of a note that joins a chord,
 * and reports what it states another way than the notes before it. `written`
 * is the value the note itself states.
 */
export function readChordStatements(
  note: ChordNote,
  written: NoteValue | undefined,
  context: ReadingContext,
): void {
  const { element, chord } = note
  const report = (states: string, what: string, found: XmlElement, named?: string): void => {
    context.report(
      'inconsistent:chord',
      `A note of a chord ${states}. MNX states the ${what} once for the chord, and the first ` +
        'stated is the one used.',
      found,
      named,
    )
  }
  const readText = (
    found: XmlElement,
    before: readonly XmlElement[],
    what: string,
    where: string,
  ): void => {
    const [own] = before
    readRestatedAttributes(found, before)
    if (!own || trimmedText(own) === trimmedText(found)) return
    report(
      `states a <${found.name}> of "${trimmedText(found)}", and the chord already states one ` +
        `of "${trimmedText(own)}"${where}`,
      what,
      found,
    )
  }

  // MusicXML allows one <stem> in a <note>.
  const stem = element.child('stem')
  if (stem) readText(stem, chord.earlier('stem', stem, note), 'stem', '')
  for (const beam of element.children('beam')) {
    const before = chord.earlier('beam', beam, note)
    readText(beam, before, 'beams', ' at its level')
    attribute(beam, 'number')
    readFan(beam, before, context)
  }

  const [grace] = stated(note, 'grace')
  const slash = slashOf(note)
  const ownSlash = chord.slash()
  if (grace && slash !== undefined && ownSlash !== undefined && slash !== ownSlash) {
    report(
      `states a slash of "${slash}" on its <grace>, and the chord already states "${ownSlash}"`,
      'slash',
      grace,
      'slash',
    )
  }

  // A grace note that joins a full note, or a full note that joins a grace
  // note, is reported for that, and takes the value of the chord.
  if (isGrace(note) !== isGrace(chord.first)) return
  const value = chord.value(context.path)
  // A note of a chord with dots and no <type> dots the chord's value.
  const own = written ?? (value && { ...value, dots: stated(note, 'dot').length })
  const [found] = [...stated(note, 'type'), ...stated(note, 'dot')]
  if (value && own && found && (own.base !== value.base || own.dots !== value.dots)) {
    report(
      `is written as ${describeValue(own)}, and the chord as ${describeValue(value)}`,
      'value',
      found,
    )
  }
}

/**
 * Reads the marks, the fermatas and the two-note tremolos of a note that joins a
 * chord. Exporters write them on every note of it. One the same as the chord's own
 * is read, and loses nothing more: the chord's own note reported any loss. One
 * written another way is reported.
 */
export function readChordMarks(
  { eventNotations, chord }: ChordNote,
  context: ReadingContext,
): void {
  const extraFermatas: EventNotation[] = []
  const reported = new Set<XmlElement>()
  const seen = new Map<EventNotation['kind'], number>()
  for (const notation of eventNotations) {
    const { kind, found } = notation
    if (kind === 'tuplet') continue
    const position = seen.get(kind) ?? 0
    seen.set(kind, position + 1)

    const own = writtenFor(chord.first.eventNotations, kind)[position]
    if (own && statesSame(own, notation)) {
      notation.block.readWhole(found)
    } else if (position === 0) {
      notation.block.read(found)
      if (reported.has(found)) continue
      reported.add(found)
      reportDisagreement(kind, found, own !== undefined, context)
    } else if (kind === 'fermata') {
      extraFermatas.push(notation)
    } else if (kind !== 'multiNoteTremolo') {
      notation.block.read(found)
      reportSecondMark(kind, found, reported, context)
    }
    // A second two-note tremolo marker stays unread, as it does on the
    // chord's own note.
  }

  // MNX states one fermata, so the ones past the first are lost on every
  // note, and one report covers them.
  const [extra] = extraFermatas
  if (extra) {
    for (const { found, block } of extraFermatas) block.readWhole(found)
    context.report(
      'unrepresentable:fermata',
      'A note of a chord carries more than one fermata, and MNX states one on the event. ' +
        (writtenFor(chord.first.eventNotations, 'fermata').length > 0
          ? "The first fermata of the chord's own note is the one converted."
          : "The chord's own note carries no fermata, so none is converted."),
      extra.found,
    )
  }
}

/**
 * Reads the tuplet markers of a note that joins a chord, and gives those that no
 * note before it states. One the chord's own note states another way is reported.
 */
export function readChordTuplets(note: ChordNote, context: ReadingContext): readonly XmlElement[] {
  const { eventNotations, chord } = note
  const owned = writtenFor(chord.first.eventNotations, 'tuplet')
  const counted: XmlElement[] = []
  for (const notation of writtenFor(eventNotations, 'tuplet')) {
    const { found, block } = notation
    const [before] = chord.earlier('tuplet', found, note)
    const own = owned.find((marker) => marker.found === before)
    if (!before) counted.push(found)
    if (own && !statesSame(own, notation)) {
      block.read(found)
      reportDisagreement('tuplet', found, true, context)
    } else if (own || peekAttribute(found, 'type') !== 'stop') {
      block.readWhole(found)
    } else {
      // Content that only this marker holds is left for the sweep to report.
      block.read(found)
      readStopRecord(found)
    }
  }
  return counted
}
