// Reading a <wedge>: one edge of a hairpin.

import type { WedgeType } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute } from '../../xml/tree.js'
import type { DirectionPlace } from './directionPlace.js'
import { nienteOutOfPlace } from '../part/spanners.js'
import type { OpenHairpin, PlacedPoint, WedgeStop } from '../part/spanners.js'
import type { PartState } from '../part/state.js'
import { entriesOf } from '../shared/tables.js'
import type { ReadingContext } from '../shared/readingContext.js'

// MusicXML's wedge types, in MNX's. A hairpin opening to the right gets
// louder; one closing gets softer.
const MUSICXML_WEDGES: Record<WedgeType, string> = {
  increasing: 'crescendo',
  decreasing: 'diminuendo',
}

// The same table the way it is read: MusicXML's word to the model's.
const WEDGE_TYPES = new Map<string, WedgeType>(
  entriesOf(MUSICXML_WEDGES).map(([shape, spelling]) => [spelling, shape]),
)

/**
 * Which edge of a hairpin a <wedge> marked, or a point partway along it. Wording written beside a start
 * goes on the hairpin. Wording beside a stop waits on the stop until the
 * pairing names the hairpin.
 */
export type WedgeReading =
  | { edge: 'start'; hairpin: OpenHairpin }
  | { edge: 'stop'; stop: WedgeStop }
  | { edge: 'continue'; point: PlacedPoint }

/**
 * A hairpin: a dynamic that grows or fades from here to somewhere later,
 * often several measures away. MusicXML marks both ends and numbers them so
 * they can be matched, as it does a slur, and MNX states the pair
 * once, on the end where it begins. A stop hands back the stop itself, which
 * wording written there can qualify. A wedge that converts to nothing reads
 * as nothing.
 */
export function readWedge(
  found: XmlElement,
  { cursor, offset, staysAtCursor, graceAtCursor, staff, placement, voice }: DirectionPlace,
  /** How many dynamics the measure holds before this one. */
  slot: number,
  state: PartState,
  context: ReadingContext,
): WedgeReading | undefined {
  const { measure, position } = offset.drawn
  const type = attribute(found, 'type')
  const number = attribute(found, 'number') ?? '1'
  // A hairpin is reported long after this, when the part is whole and the
  // pairing finds an edge with nothing to join it to, so the <wedge> is
  // recorded with the edge.
  const where = context.writtenAt(found)

  if (type === 'stop') {
    // Grace notes written before the stop are drawn under the hairpin. Which
    // of them it ends on is settled once the measure is whole.
    const stop = state.spanners.stopWedge(
      number,
      measure,
      position,
      staysAtCursor && graceAtCursor,
      staff,
      voice?.value,
      where,
      cursor,
    )
    // What a niente here means depends on the hairpin it closes, which the
    // pairing settles.
    if (readNiente(found, context)) stop.niente = true
    return { edge: 'stop', stop }
  }

  const wedge = type === undefined ? undefined : WEDGE_TYPES.get(type)
  if (!wedge) {
    // "continue" marks a point partway along a hairpin, which MNX has no need
    // of, since it states only where one begins and ends. It can state the side
    // of the hairpin.
    if (type === 'continue') {
      if (readNiente(found, context)) {
        context.report(
          'unresolved:attribute-value',
          nienteOutOfPlace('partway along a hairpin'),
          found,
          'niente',
        )
      }
      const point = state.spanners.continueWedge({
        number,
        measure,
        position,
        staff,
        directionVoice: voice?.value,
        where,
        cursor,
      })
      return { edge: 'continue', point }
    }
    // Not carried over with the rest of the hairpin, which is reported whole.
    attribute(found, 'niente')
    context.reportUndefinedAttribute(found, 'type', 'so the whole hairpin is not carried over.')
    // The stop the source wrote for this hairpin goes with it, unreported: a
    // stop states its type as the word "stop", handled above, so an unknown
    // type can only be meant as a start.
    state.spanners.dropWedgeStart(number, measure, position, staff, voice?.value, where, cursor)
    return undefined
  }

  // A hairpin states no value of its own: what it grows from and to is said
  // by the plain marks around it. A crescendo from niente is the exception.
  const niente = readNiente(found, context)
  const hairpin: OpenHairpin = {
    measure,
    position,
    wedge,
    ...(niente && wedge === 'increasing' ? { value: 'n' } : {}),
    ...(niente && wedge === 'decreasing' ? { nienteAt: where } : {}),
    staff,
    ...(placement !== undefined ? { placement } : {}),
    ...(voice !== undefined ? { voice: voice.value } : {}),
    slot,
  }
  state.spanners.startWedge(hairpin, number, where, cursor)
  return { edge: 'start', hairpin }
}

/**
 * Whether a <wedge> draws the circle of niente at its point. A crescendo's
 * point is where it starts, and a diminuendo's is where it ends.
 */
function readNiente(found: XmlElement, context: ReadingContext): boolean {
  const niente = attribute(found, 'niente')
  if (niente === undefined || niente === 'no') return false
  if (niente === 'yes') return true
  context.reportUndefinedAttribute(found, 'niente', 'so the hairpin is drawn without the circle.')
  return false
}
