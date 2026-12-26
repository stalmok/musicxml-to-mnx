// What the notes of a chord state for the chord as a whole: its stem, its
// beams, its written value and its grace slash. MNX states each once, on the
// event or on its grace group. MusicXML states them on each note, and a source
// may leave one off the chord's first note.

import type { DocumentPath } from '../../errors.js'
import type { NoteValue } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, children, peekAttribute, peeking, trimmedText } from '../../xml/tree.js'
import { isBeamValue, MOST_BEAM_LEVELS, reportFan } from '../notation/beams.js'
import { describeValue } from '../shared/duration.js'
import { reportUnreadAttributes } from '../shared/element.js'
import { parseWholeNumber } from '../shared/numbers.js'
import { writtenValueOf } from './writtenValues.js'
import type { ReadingContext } from '../shared/readingContext.js'

/** Whether a note joins the chord of the note before it. */
export function joinsChord(note: XmlElement): boolean {
  return note.children.some(({ name }) => name === 'chord')
}

/**
 * The first note of a chord, with what only a later note of it states. `at` is
 * where the note stands in what its measure holds. A note that nothing is
 * added to comes back as it is.
 */
export function withChordStatements(
  note: XmlElement,
  measure: readonly XmlElement[],
  at: number,
): XmlElement {
  return peeking(() => {
    let whole = note
    for (let index = at + 1; index < measure.length; index++) {
      const found = measure[index]
      if (found?.name !== 'note') continue
      if (!joinsChord(found)) break
      const lent = lentBy(found, whole)
      const slash = lentSlash(found, whole)
      if (lent.length === 0 && slash === undefined) continue
      const own = slash === undefined ? whole.children : withSlash(whole.children, slash)
      whole = { ...whole, children: [...own, ...lent] }
    }
    return whole
  })
}

/** The children of a later note that state what the chord does not yet. */
function lentBy(member: XmlElement, chord: XmlElement): XmlElement[] {
  // A note stating neither a value nor a length is refused, whatever the
  // others state.
  const lendsType =
    !child(chord, 'type') &&
    (isGrace(chord) || child(chord, 'duration') !== undefined) &&
    isGrace(member) === isGrace(chord)
  const lendsDots = lendsType && !child(chord, 'dot')
  return member.children.flatMap((found) => {
    if (found.name === 'stem') return child(chord, 'stem') ? [] : [found]
    if (found.name === 'beam') return beamAtLevelOf(found, chord) ? [] : [found]
    // The later note is read for its own value too, and its attributes are
    // reported there.
    const lends = found.name === 'type' ? lendsType : found.name === 'dot' && lendsDots
    return lends ? [{ ...found, attributes: {} }] : []
  })
}

/** The slash a later note states where the chord is a grace chord that states none. */
function lentSlash(member: XmlElement, chord: XmlElement): string | undefined {
  const grace = child(chord, 'grace')
  if (!grace || attribute(grace, 'slash') !== undefined) return undefined
  return slashOf(member)
}

const isGrace = (note: XmlElement): boolean => child(note, 'grace') !== undefined

function withSlash(noteChildren: readonly XmlElement[], slash: string): XmlElement[] {
  return noteChildren.map((found) =>
    found.name === 'grace' ? { ...found, attributes: { ...found.attributes, slash } } : found,
  )
}

/** MusicXML allows one <grace> in a <note>. */
function slashOf(note: XmlElement): string | undefined {
  const grace = child(note, 'grace')
  return grace && attribute(grace, 'slash')
}

/** The <beam> of a chord at the level another states. A note states one for each level. */
function beamAtLevelOf(beam: XmlElement, chord: XmlElement): XmlElement | undefined {
  return children(chord, 'beam').find((own) => beamLevelOf(own) === beamLevelOf(beam))
}

/** A level that is not a number is compared as written. */
function beamLevelOf(beam: XmlElement): number | string {
  const stated = attribute(beam, 'number') ?? '1'
  return parseWholeNumber(stated) ?? stated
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
 * Reports the fan of a later note's <beam>, as it is reported on the first
 * note. `before` is the <beam> at its level on the notes before it.
 */
function reportOwnFan(
  beam: XmlElement,
  before: readonly XmlElement[],
  context: ReadingContext,
): void {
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
 * Reports the attributes of a later note's <stem> or <beam> that no note
 * before it states. `before` is the same element on those notes.
 */
function reportOwnAttributes(
  found: XmlElement,
  before: readonly XmlElement[],
  context: ReadingContext,
): void {
  for (const name of Object.keys(found.attributes)) {
    if (restates(found, name, before)) attribute(found, name)
  }
  reportUnreadAttributes(found, context)
}

/** The first note of a chord, as withChordStatements gives it, and the notes read after it. */
export type ChordNotes = [first: XmlElement, ...later: XmlElement[]]

/**
 * Reports what a later note of a chord states another way than the notes
 * before it. The first of them states whatever a later note does.
 */
export function reportChordDisagreements(
  member: XmlElement,
  before: Readonly<ChordNotes>,
  context: ReadingContext,
): void {
  const [chord] = before
  const report = (states: string, what: string, found: XmlElement, named?: string): void => {
    context.report(
      'inconsistent:chord',
      `A note of a chord ${states}. MNX states the ${what} once for the chord, and the first ` +
        'stated is the one used.',
      found,
      named,
    )
  }
  const reportText = (
    found: XmlElement,
    own: XmlElement | undefined,
    what: string,
    where: string,
  ): void => {
    const stated = own && trimmedText(own)
    if (stated === undefined || stated === trimmedText(found)) return
    report(
      `states a <${found.name}> of "${trimmedText(found)}", and the chord already states one ` +
        `of "${stated}"${where}`,
      what,
      found,
    )
  }

  // MusicXML allows one <stem> in a <note>.
  const stem = child(member, 'stem')
  if (stem) {
    reportText(stem, child(chord, 'stem'), 'stem', '')
    reportOwnAttributes(
      stem,
      before.flatMap((note) => child(note, 'stem') ?? []),
      context,
    )
  }
  for (const beam of children(member, 'beam')) {
    reportText(beam, beamAtLevelOf(beam, chord), 'beams', ' at its level')
    const beams = before.flatMap((note) => beamAtLevelOf(beam, note) ?? [])
    reportOwnFan(beam, beams, context)
    reportOwnAttributes(beam, beams, context)
  }

  const grace = child(member, 'grace')
  const slash = slashOf(member)
  const ownSlash = slashOf(chord)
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
  if (isGrace(member) !== isGrace(chord)) return
  const value = valueOf(chord, undefined, context.path)
  const own = valueOf(member, value, context.path)
  const found = child(member, 'type') ?? child(member, 'dot')
  if (value && own && found && (own.base !== value.base || own.dots !== value.dots)) {
    report(
      `is written as ${describeValue(own)}, and the chord as ${describeValue(value)}`,
      'value',
      found,
    )
  }
}

/** The value a note states. A note of a chord with dots and no <type> dots the chord's. */
function valueOf(
  note: XmlElement,
  chord: NoteValue | undefined,
  path: DocumentPath,
): NoteValue | undefined {
  const dots = children(note, 'dot').length
  return writtenValueOf(child(note, 'type'), dots, path) ?? (chord && { ...chord, dots })
}
