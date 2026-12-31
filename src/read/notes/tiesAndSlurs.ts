// Reading the tie and slur starts and stops a note carries. Each goes to the
// part's tie or slur resolver, which pairs them once the whole part is read.

import { addFractions } from '../../fraction.js'
import type { CurveSide, KitNote, LineType, Note } from '../../model/score.js'
import type { WrittenAt } from '../shared/collector.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, peekAttribute } from '../../xml/tree.js'
import { readRestatedAttributes, restates } from './chordNotes.js'
import type { ChordNote } from './chordNotes.js'
import type { NoteStatement } from './noteStatement.js'
import type { PartState } from '../part/state.js'
import { recogniser } from '../shared/tables.js'
import { tiePairing } from '../part/ties.js'
import type { TieSide } from '../part/ties.js'
import type { PlacedEvent } from '../measure/voiceLine.js'
import type { MeasureContext, ReadingContext } from '../shared/readingContext.js'

/**
 * A <tie> says a tie begins or ends on this note. A note in the middle of a
 * chain carries both, which is why every one of them is read.
 */
export function readTies(
  { element, tieds }: NoteStatement,
  note: Note | KitNote,
  voice: string | undefined,
  { start: at, duration }: PlacedEvent,
  grace: boolean,
  state: PartState,
  context: MeasureContext,
): void {
  const pairedBy = tiePairing(note)
  state.ties.sounding(pairedBy, voice, context.measureIndex, at, grace)
  const ties = element.children('tie')
  const sides = tiedSides(tieds, context)
  const startSides = sidesOf(sides, ['start', 'continue'])

  // A tie is reported once the part is whole, so the element each edge is
  // written with is recorded with the edge.
  const edges = tieEdges(ties, tieds, context)
  // A "continue" on a note that starts no tie can only be about the one it ends.
  const startsTie = edges.some((edge) => edge.kind === 'start')
  const stopSides = sidesOf(sides, startsTie ? ['stop'] : ['stop', 'continue'])
  for (const edge of edges) {
    const where = edge.where
    if (edge.kind === 'stop') {
      state.ties.stopTie(
        note,
        pairedBy,
        voice,
        stopSides,
        edge.drawn,
        edge.inferred,
        context.measureIndex,
        at,
        grace,
        where,
      )
    } else {
      state.ties.startTie(
        note,
        pairedBy,
        voice,
        startSides,
        edge.drawn,
        context.measureIndex,
        at,
        duration ? addFractions(at, duration) : at,
        grace,
        where,
      )
    }
  }

  // A let-ring (l.v.) tie rings out with no ending note. MusicXML 4.0 states
  // it as type "let-ring" on <tied>. A <tie> of that type is read the same
  // way, though MusicXML allows only start and stop there. MNX states it as a
  // tie's `lv`, with no target. A note can state two, each on its own side.
  const letRing =
    ties.some((tie) => attribute(tie, 'type') === 'let-ring') ||
    tieds.some((tied) => attribute(tied, 'type') === 'let-ring')
  if (!letRing) return
  const ringing = new Set(sidesOf(sides, ['let-ring']).map(({ side }) => side))
  for (const side of ringing.size > 0 ? ringing : [undefined]) state.ties.letRing(note.id, side)
}

/**
 * The tie edges a note carries, in the order they apply: a note in the middle
 * of a chain ends the tie before it and then starts the next.
 *
 * <tie> is the sounded tie and <tied> the drawn one, so an edge the note
 * states in both is read from <tie>. An edge stated in <tied> alone is read
 * from that: a note that is not sounded, such as a cue, states no <tie>, and
 * a note can state one edge in <tie> and the other only in <tied>. An edge is
 * drawn where the note states it in <tied>. A stop is `inferred` where only a
 * <tied> continue beside a start implies it.
 */
function tieEdges(
  ties: readonly XmlElement[],
  tieds: readonly XmlElement[],
  context: ReadingContext,
): { kind: 'start' | 'stop'; where: WrittenAt; drawn: boolean; inferred: boolean }[] {
  const starts: WrittenAt[] = []
  const stops: WrittenAt[] = []
  let inferredStop = false
  for (const tie of ties) {
    const type = attribute(tie, 'type')
    if (type === 'stop') stops.push(context.writtenAt(tie))
    else if (type === 'start') starts.push(context.writtenAt(tie))
    else if (type !== 'let-ring') {
      context.reportUndefinedAttribute(tie, 'type', 'and is not carried over.')
    }
  }

  const tiedTypes = tieds.map((tied) => attribute(tied, 'type'))
  const drawnStart = tiedTypes.includes('start') || tiedTypes.includes('continue')
  const drawnStop = tiedTypes.includes('stop') || tiedTypes.includes('continue')

  // Each edge is read from <tied> only where no <tie> states it. A let-ring
  // <tie> states no edge.
  const startInTie = starts.length > 0
  const stopInTie = stops.length > 0
  for (const tied of tieds) {
    const type = attribute(tied, 'type')
    if (type === 'start') {
      if (!startInTie) starts.push(context.writtenAt(tied))
    } else if (type === 'stop') {
      if (!stopInTie) stops.push(context.writtenAt(tied))
    } else if (type === 'continue') {
      // With no <tie>, a "continue" is the middle of a chain, which <tie>
      // writes as a stop and a start on the one note. Beside a <tie> it draws
      // the edges that <tie> states, and adds none. Beside another <tied> it
      // adds the edge that one does not state. The note can be the first of
      // the chain where that one is a start, so the stop can lead nowhere.
      if (startInTie || stopInTie) continue
      const where = context.writtenAt(tied)
      if (!tiedTypes.includes('start')) starts.push(where)
      if (!tiedTypes.includes('stop')) {
        stops.push(where)
        inferredStop = tiedTypes.includes('start')
      }
    } else if (type !== 'let-ring') {
      context.reportUndefinedAttribute(tied, 'type', 'and is not carried over.')
    }
  }

  // Every stop before every start, whichever order the document writes them
  // in. A note is the middle of a chain only one way round: it ends the tie
  // before it and then starts the next. Taken as written, a note stating its
  // start first would close that tie and be tied to itself.
  return [
    ...stops.map((where) => ({
      kind: 'stop' as const,
      where,
      drawn: drawnStop,
      inferred: inferredStop,
    })),
    ...starts.map((where) => ({
      kind: 'start' as const,
      where,
      drawn: drawnStart,
      inferred: false,
    })),
  ]
}

/** The side of each <tied> of a note that states one. */
function tiedSides(tieds: readonly XmlElement[], context: ReadingContext): TieSide[] {
  return tieds.flatMap((element) => {
    // A tie joins notes of one pitch, so its number tells it from no other.
    attribute(element, 'number')
    const stated = statedCurveSide(element, context)
    return stated ? [{ ...stated, where: context.writtenAt(element) }] : []
  })
}

// The sides stated by the <tied> edges of the given types, in the order they
// are written. MNX's tie states one side, so the start's first is the tie's, and
// the stop's first stands in where the start states none. A "continue" starts the
// next tie of a chain, so its side is that tie's, as a start's is. A let-ring
// tie is its own tie, with its own side.
function sidesOf(
  sides: readonly TieSide[],
  types: readonly ('start' | 'stop' | 'continue' | 'let-ring')[],
): TieSide[] {
  return sides.filter(({ where }) => {
    const type = attribute(where.element, 'type')
    return types.some((wanted) => wanted === type)
  })
}

/**
 * Slurs are matched by the number the source gives them, across the part.
 *
 * Each end records where it stands, because the pairing runs once the whole
 * part is read rather than as the ends are met: a <backup> can write a stop
 * before the start the music puts first.
 *
 * MNX states a slur on the event, and names the note where it is one that
 * joins a chord, which `joining` is the id of. One that a note of the chord
 * before it states is the same slur written again, and what it loses is reported
 * once for the chord.
 */
export function readSlurs(
  note: ChordNote,
  { event, start: at }: PlacedEvent,
  voice: string | undefined,
  state: PartState,
  context: MeasureContext,
  grace: boolean,
  joining?: string,
): void {
  const slurs = note.notations.flatMap((block) => block.children('slur'))
  if (slurs.length === 0) return
  for (const slur of stopsFirst(slurs)) {
    const where = context.writtenAt(slur)
    const type = attribute(slur, 'type')
    const number = attribute(slur, 'number') ?? '1'
    // Every edge is read for its side, so the attributes are accounted for
    // wherever the source writes them. Only the start's and the stop's go
    // anywhere: a "continue" edge's side has no home in MNX and is dropped.
    const before = note.chord.earlier('slur', slur, note)
    const side = statedCurveSide(slur, context, before)?.side
    const lineType = type === 'start' ? slurLineType(slur, context, before) : undefined
    if (before.length > 0) {
      readRestatedAttributes(slur, before)
      const sides = before.map((one) => curveSideOf(one)?.side)
      const drawn = type === 'start' || type === 'stop'
      if (drawn && (isNew(side, sides) || isNew(lineType, before.map(lineTypeOf)))) {
        context.report(
          'inconsistent:marking',
          'A note of a chord draws a slur another way than the chord does. ' +
            "The chord's own is the one converted.",
          slur,
        )
      }
      continue
    }
    if (type === 'stop') {
      state.slurs.stopSlur(
        event,
        joining,
        number,
        side,
        voice,
        context.measureIndex,
        at,
        grace,
        where,
      )
    } else if (type === 'start') {
      state.slurs.startSlur(
        event,
        joining,
        number,
        side,
        lineType,
        voice,
        context.measureIndex,
        at,
        grace,
        where,
      )
    } else if (type !== 'continue') {
      // "continue" marks a note partway along a slur. MNX states only where a
      // slur begins and ends, so there is nothing for it to carry, and
      // nothing is lost by passing over it.
      context.reportUndefinedAttribute(slur, 'type', 'and is not carried over.')
    }
  }
}

/** Whether a note states a value, and one that no note before it states. */
function isNew<T>(stated: T | undefined, before: readonly (T | undefined)[]): boolean {
  return stated !== undefined && !before.includes(stated)
}

/**
 * A note's slur edges with every stop before every start, whichever order the
 * document writes them in. A slur cannot start and end on one note, so a stop
 * closes a slur opened before the note, as a tie's does.
 */
export function stopsFirst(edges: readonly XmlElement[]): XmlElement[] {
  const isStop = (edge: XmlElement) => attribute(edge, 'type') === 'stop'
  return [...edges.filter(isStop), ...edges.filter((edge) => !isStop(edge))]
}

// The side a slur or tie is drawn on. MusicXML states it two ways at once:
// orientation (over/under) is the curve itself, placement (above/below) only
// where the notation sits, so the orientation wins where they disagree and
// the placement stands in where the source states no orientation MusicXML
// defines. Both are read off every edge either way.
const CURVE_SIDES = {
  orientation: new Map<string, CurveSide>([
    ['over', 'up'],
    ['under', 'down'],
  ]),
  placement: new Map<string, CurveSide>([
    ['above', 'up'],
    ['below', 'down'],
  ]),
}

/** A side, and the attribute that states it. */
interface StatedSide {
  side: CurveSide
  attribute: keyof typeof CURVE_SIDES
}

const SIDE_ATTRIBUTES = ['orientation', 'placement'] as const

/**
 * The side an element states. A value MusicXML does not define is reported,
 * unless one of `before`, the same curve on the notes before, states it too.
 */
function statedCurveSide(
  element: XmlElement,
  context: ReadingContext,
  before: readonly XmlElement[] = [],
): StatedSide | undefined {
  for (const name of SIDE_ATTRIBUTES) {
    const written = attribute(element, name)
    if (written === undefined || CURVE_SIDES[name].has(written)) continue
    if (restates(element, name, before)) continue
    context.reportUndefinedAttribute(element, name, 'and is not carried over.')
  }
  return curveSideOf(element)
}

/** The side an element states, not recorded as read. */
function curveSideOf(element: XmlElement): StatedSide | undefined {
  const [first] = SIDE_ATTRIBUTES.flatMap((name) => {
    const side = CURVE_SIDES[name].get(peekAttribute(element, name) ?? '')
    return side ? [{ side, attribute: name }] : []
  })
  return first
}

// MusicXML's line-type values are the same words MNX states, so a known one
// passes straight through. Any other is reported, once for a chord, and the slur
// is converted without a line type.
const isLineType = recogniser<LineType>({ dashed: true, dotted: true, solid: true, wavy: true })

function slurLineType(
  slur: XmlElement,
  context: ReadingContext,
  before: readonly XmlElement[],
): LineType | undefined {
  const written = attribute(slur, 'line-type')
  const known = written === undefined || isLineType(written)
  if (!known && !restates(slur, 'line-type', before)) {
    context.reportUndefinedAttribute(slur, 'line-type', 'and is not carried over.')
  }
  return lineTypeOf(slur)
}

/** The line type a slur states, not recorded as read. */
function lineTypeOf(slur: XmlElement): LineType | undefined {
  const lineType = peekAttribute(slur, 'line-type')
  return lineType !== undefined && isLineType(lineType) ? lineType : undefined
}

/** Whether a slur starts or stops in a note's <notations>, rather than passing over it. */
export function statesSlurEnd(note: XmlElement): boolean {
  return note.children.some(
    (block) =>
      block.name === 'notations' &&
      block.children.some(
        (c) =>
          c.name === 'slur' &&
          (attribute(c, 'type') === 'start' || attribute(c, 'type') === 'stop'),
      ),
  )
}
