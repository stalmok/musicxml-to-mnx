// Reading where a <direction> is: the point its <offset> draws it at, its
// staff, the side of the staff it is on, and the voice it names. Every mark of
// the direction takes these.

import { compareFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { WarningCode } from '../../warnings.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, trimmedText } from '../../xml/tree.js'
import { divisionsInForce, wholeNotesOf } from '../part/divisions.js'
import { stated } from '../shared/element.js'
import type { ElementReader, Stated } from '../shared/element.js'
import { placementOf } from '../notation/marks.js'
import { FARTHEST_OFFSET } from '../part/measureMarks.js'
import type { PartPosition } from '../shared/places.js'
import { voiceNamed } from '../shared/voiceName.js'
import { parseDecimal, parseExactDecimal, readIntegerInRange } from '../shared/numbers.js'
import type { MeasureContext, ReadingContext } from '../shared/readingContext.js'
import type { PartState } from '../part/state.js'
import type { HasGraceNotesAt } from '../shared/timeline.js'

/** Where a direction is. */
export interface DirectionPlace {
  /** Where the cursor stands, in the measure the direction is written in. */
  readonly cursor: PartPosition
  readonly offset: OffsetReading
  /**
   * Where the music takes note of the direction, in the measure it is written
   * in. A jump, a sign it goes to and a tuning belong to that measure, wherever
   * they are drawn.
   */
  readonly takesEffect: Fraction
  /** Whether the offset draws the direction in another measure than it is written in. */
  readonly leavesMeasure: boolean
  /** Whether it is drawn where the cursor stands. */
  readonly staysAtCursor: boolean
  /** The staff the direction names, where it names one. */
  readonly namedStaff: number | undefined
  /** The staff its marks state. */
  readonly staff: number | undefined
  /**
   * Which side of the staff it is drawn on. MNX states it on the dynamic and
   * the octave shift.
   */
  readonly placement: 'above' | 'below' | undefined
  /**
   * The voice it names, and the <voice>. It is the voice of the note the
   * direction is drawn by, where MNX narrows a mark to one voice, so
   * DirectionVoices decides which marks keep it.
   */
  readonly voice: Stated<string> | undefined
  /**
   * Whether grace notes stand at the cursor and were written before this
   * direction. A span stopping there is drawn over them, so its end names the
   * last of them rather than the place they all share. An octave shift reads
   * its end from the cursor whatever an <offset> says, so it looks for them
   * either way. A hairpin is drawn where the offset puts it, and looks for
   * them only where that is the cursor: the source says nothing about
   * which grace note an offset falls beside, so none is named.
   */
  readonly graceAtCursor: boolean
}

/** Where a mark at the cursor stands, or one drawn `offset` from it. */
export type MarkedAt = (offset?: Fraction) => Fraction

export function readDirectionPlace(
  element: ElementReader,
  markedAt: MarkedAt,
  hasGraceNotesAt: HasGraceNotesAt,
  state: PartState,
  context: MeasureContext,
): DirectionPlace {
  const position = markedAt()
  const cursor = { measure: context.measureIndex, position }
  const offset = readOffset(element, cursor, markedAt, state, context)
  const leavesMeasure = offset.drawn.measure !== cursor.measure

  // A direction says which staff it belongs under. A tempo is the score's,
  // but MNX states the staff on a dynamic. Stated only where the part has more
  // than one staff in some measure: MNX counts the staves once for the part, and
  // reads a mark naming none as every staff's. Where the part has one staff here
  // and more elsewhere, the direction is on the first.
  const staffElement = element.child('staff')
  const namedStaff = staffElement
    ? readIntegerInRange(staffElement, context.path, 1, state.staves.count)
    : undefined
  const staff = state.staves.several
    ? (namedStaff ?? (state.staves.count === 1 ? 1 : undefined))
    : undefined

  const placement = placementOf(element.element)
  // MusicXML allows one <voice> on a direction.
  const voiceElement = element.child('voice')

  return {
    cursor,
    offset,
    takesEffect: leavesMeasure ? position : offset.drawn.position,
    leavesMeasure,
    staysAtCursor: !leavesMeasure && compareFractions(offset.drawn.position, position) === 0,
    namedStaff,
    staff,
    placement,
    voice: voiceElement && stated(voiceNamed(voiceElement), voiceElement),
    graceAtCursor: hasGraceNotesAt(position, staff),
  }
}

/** What an <offset> states, and where it draws the marks of its direction. */
interface OffsetReading {
  readonly drawn: PartPosition
  readonly written: string
  readonly element: XmlElement
}

/**
 * Where the marks of a direction are drawn: where the cursor has reached, plus
 * whatever <offset> says. The offset is often negative, to pull a mark written
 * after its note back on to it. It can carry the mark over a barline.
 */
function readOffset(
  direction: ElementReader,
  cursor: PartPosition,
  markedAt: MarkedAt,
  state: PartState,
  context: ReadingContext,
): OffsetReading {
  // MusicXML allows one <offset> in a <direction>.
  const element = direction.child('offset')
  if (!element) return { drawn: cursor, written: '', element: direction.element }

  // Says whether a <sound> beside the mark plays where the mark is drawn. The
  // output holds no <sound>, and an MNX mark plays where it stands.
  attribute(element, 'sound')

  const written = trimmedText(element)
  const stays = (code: WarningCode, reason: string): OffsetReading => {
    context.report(code, `An <offset> of ${reason}`, element)
    return { drawn: cursor, written, element }
  }
  // MusicXML measures an offset in divisions and allows a fractional one. One
  // that is not a number, or cannot be read exactly, is reported, and the mark
  // stays where it was written.
  if (parseDecimal(written) === undefined) {
    return stays(
      'unresolved:element-value',
      `"${written}" is not a number of divisions, and is not applied.`,
    )
  }
  const count = parseExactDecimal(written)
  if (count === undefined) {
    return stays(
      'unsupported:element',
      `"${written}" divisions cannot be read exactly, and is not applied.`,
    )
  }

  const divisions = divisionsInForce(state, context, element)
  const drawn = state.marks.reach({
    measure: cursor.measure,
    position: markedAt(wholeNotesOf(count, divisions)),
  })
  if (drawn === 'too far') {
    return stays(
      'unresolved:element-value',
      `${written} carries the mark more than ${String(FARTHEST_OFFSET)} measures away, or ` +
        'before the start of the score. The offset is not applied.',
    )
  }
  if (drawn === 'over a break') {
    return stays(
      'unrepresentable:element',
      `${written} carries the mark over a break between two systems. MNX draws a mark in the ` +
        'system of its measure, so the offset is not applied.',
    )
  }
  if (drawn === 'past the end') {
    return stays(
      'unrepresentable:element',
      `${written} carries the mark past the end of the score, where MNX has no measure to state ` +
        'it in. The offset is not applied.',
    )
  }
  // A rehearsal mark names the measure it is written in.
  const marksRehearsal = () =>
    direction.blocks('direction-type').some((type) => type.child('rehearsal') !== undefined)
  if (drawn.measure !== cursor.measure && marksRehearsal()) {
    return stays(
      'unrepresentable:element',
      `${written} draws a rehearsal mark in another measure than the one it names. The offset is ` +
        'not applied.',
    )
  }
  return { drawn, written, element }
}
