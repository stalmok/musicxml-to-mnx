// The notes of a chord, collected before any of them is read, and the rule that
// merges what they state.
//
// MNX states a chord as one event. MusicXML writes a <note> for each of its
// notes, and any of them can state what belongs to the whole chord. A source may
// leave it off the chord's first note, or state two that differ.
//
// - Stem, written value, slash of a grace note: the first one stated.
// - Beam: the first one stated at each level.

import type { DocumentPath } from '../../errors.js'
import type { NoteValue } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, peekAttribute, trimmedText } from '../../xml/tree.js'
import { isBeamValue, MOST_BEAM_LEVELS, reportFan } from '../notation/beams.js'
import { describeValue } from '../shared/duration.js'
import { ElementReader } from '../shared/element.js'
import { parseWholeNumber } from '../shared/numbers.js'
import { writtenValueOf } from './writtenValues.js'
import type { ReadingContext } from '../shared/readingContext.js'

/** One note of a chord. A note that no other joins is a chord of one. */
export interface ChordNote {
  readonly element: ElementReader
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
    const note = { element: new ElementReader(found), chord: this }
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

  /** What the notes before `note` state under the name of `found`, which is on `note`. */
  earlier(kind: NamedKind, found: XmlElement, note: ChordNote): readonly XmlElement[] {
    const name = NAMES[kind](found)
    return this.#notes
      .slice(0, this.#notes.indexOf(note))
      .flatMap((before) => stated(before, kind))
      .filter((before) => NAMES[kind](before) === name)
  }

  /** The statements of a kind that no note before states. */
  #counted(kind: NamedKind): readonly XmlElement[] {
    return this.#notes.flatMap((note) =>
      stated(note, kind).filter((found) => this.earlier(kind, found, note).length === 0),
    )
  }
}

/** The elements of a name on a note, not recorded as read. The note's own reader reads them. */
function stated({ element }: ChordNote, name: string): readonly XmlElement[] {
  return element.element.children.filter((found) => found.name === name)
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
function restates(found: XmlElement, name: string, before: readonly XmlElement[]): boolean {
  return before.some((one) => peekAttribute(one, name) === peekAttribute(found, name))
}

/**
 * Reads the attributes of `found` that a note before states with the same value.
 * The others stay unread, which is what reports them.
 */
function readRestatedAttributes(found: XmlElement, before: readonly XmlElement[]): void {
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
