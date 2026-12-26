// Reading an <octave-shift>: a stretch drawn an octave or more from where it
// sounds.

import type { OttavaAmount } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute } from '../../xml/tree.js'
import { parseWholeNumber } from '../shared/numbers.js'
import type { DirectionPlace } from './directionPlace.js'
import type { OpenOttava, PlacedPoint, PlacedStop } from '../part/spanners.js'
import type { PartState } from '../part/state.js'
import type { ReadingContext } from '../shared/readingContext.js'

// How far MusicXML's octave-shift sizes move the music, in octaves, each way
// the shift can go. The numbers are the ones written on the page: 8va is one
// octave, 15ma two. MNX states the other direction as a negative amount.
// Both are written out, not negated at the call site, so each value stays in
// the model's union.
const SHIFT_SIZES = new Map<number, Record<'up' | 'down', OttavaAmount>>([
  [8, { down: 1, up: -1 }],
  [15, { down: 2, up: -2 }],
  [22, { down: 3, up: -3 }],
])

/**
 * The amount a starting shift moves the music, or nothing where the type or
 * the size says none MNX can state, which is reported. MusicXML's size is a
 * whole number above zero, 8 where none is written, and allows spaces around
 * it. MNX shifts by one to three octaves.
 */
function startingShift(
  found: XmlElement,
  type: string | undefined,
  size: string | undefined,
  context: ReadingContext,
): OttavaAmount | undefined {
  const ending = 'so the whole shift is not carried over.'
  if (type !== 'up' && type !== 'down') {
    context.reportUndefinedAttribute(found, 'type', ending)
    return undefined
  }
  const stated = size === undefined ? 8 : parseWholeNumber(size.trim())
  if (stated === undefined || stated < 1) {
    context.reportUndefinedAttribute(found, 'size', ending)
    return undefined
  }
  const shift = SHIFT_SIZES.get(stated)
  if (!shift) {
    context.report(
      'unrepresentable:octave-shift-size',
      `An <octave-shift> of size ${String(stated)} cannot be expressed in MNX, which ` +
        `shifts by one to three octaves, ${ending}`,
      found,
      'size',
    )
    return undefined
  }
  return shift[type]
}

/** Which end of an octave shift an <octave-shift> marked, or a point partway along it. */
export type OctaveShiftReading =
  | { edge: 'start'; shift: OpenOttava }
  | { edge: 'stop'; stop: PlacedStop }
  | { edge: 'continue'; point: PlacedPoint }

/**
 * An octave shift: a stretch drawn an octave or more from where it sounds, to
 * keep it off the ledger lines.
 *
 * The two specs state the sign in opposite terms. MusicXML's type is which
 * way the notes were moved to get them onto the staff, so 8va, where the
 * music sounds higher than it is drawn, is a shift "down". MNX's value is
 * how far the written pitch sits below the sounded one, so the same 8va is a
 * positive 1. Both formats put the sounding pitch on the notes, so nothing is
 * transposed; this says only how the passage is drawn.
 *
 * Returns the end of a shift that stands here, or the point partway along one, if
 * there is one.
 */
export function readOctaveShift(
  found: XmlElement,
  { cursor, offset, graceAtCursor, staff, placement, voice }: DirectionPlace,
  state: PartState,
  context: ReadingContext,
): OctaveShiftReading | undefined {
  // An offset moves the sign on the page, not the music the shift covers. An end
  // carried into another measure stays at the cursor for that reason.
  const { measure, position } = offset.drawn.measure === cursor.measure ? offset.drawn : cursor
  const type = attribute(found, 'type')
  const number = attribute(found, 'number') ?? '1'
  // Read before the edges split, because a stop or continue restates the
  // start's size and the shift's octaves come from the start alone.
  const size = attribute(found, 'size')
  // Recorded with the edge for the same reason a hairpin's is: the shift is
  // reported once the part is whole.
  const where = context.writtenAt(found)

  if (type === 'stop') {
    // Which event the shift ends on is settled once the measure is whole,
    // because a <backup> can write that event after this stop. It is read
    // from where the cursor stood, not from where an <offset> draws the stop.
    const stop = state.spanners.stopOttava(
      number,
      measure,
      position,
      cursor.position,
      graceAtCursor,
      staff,
      voice?.value,
      where,
    )
    return { edge: 'stop', stop }
  }
  // "continue" marks a point partway along one, which MNX has no need of. It can
  // state the side of the shift.
  if (type === 'continue') {
    const point = state.spanners.continueOttava({
      number,
      measure,
      position,
      staff,
      directionVoice: voice?.value,
      where,
    })
    return { edge: 'continue', point }
  }

  const value = startingShift(found, type, size, context)
  if (value === undefined) {
    // The stop the source wrote for this shift goes with it, unreported: only
    // "stop" and "continue" are handled above, so an unknown type can only be
    // meant as a start.
    state.spanners.dropOttavaStart(number, measure, position, staff, voice?.value, where)
    return undefined
  }

  const shift: OpenOttava = {
    measure,
    position,
    value,
    staff,
    ...(placement !== undefined ? { placement } : {}),
    ...(voice !== undefined ? { voice: voice.value } : {}),
  }
  state.spanners.startOttava(shift, number, where)
  return { edge: 'start', shift }
}
