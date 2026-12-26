// The ties, beams, hairpins and octave shifts that run over a change of
// instrument. MNX gives each instrument a part of its own, which holds these
// marks only while it plays. A slur and a lyric's extender line can end on an
// event of another part, so they run on.

import {
  addFractions,
  compareFractions,
  divideFractions,
  fraction,
  isZero,
  multiplyFractions,
} from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type {
  Beam,
  Dynamic,
  Event,
  GradualDynamic,
  Measure,
  MultiNoteTremolo,
  Ottava,
  Sequence,
  SequenceItem,
  SpanStop,
  Tie,
  TieTarget,
  Tuplet,
} from '../model/score.js'
import type { WarningCollector } from './collector.js'
import { settleGraceIndex } from './graceMarks.js'
import type { InstrumentStretch } from './instrumentChanges.js'
import { changeEvents, changeNotes, itemLength, lengthOfQuantity } from './sequenceItems.js'
import type { Stretches } from './stretches.js'

const MESSAGES = {
  tie:
    'A tie runs over a change of instrument. MNX gives each instrument a part of its own, and ' +
    'states a tie between notes of one part. The tie is left out.',
  beam:
    'A beam runs over a change of instrument. MNX gives each instrument a part of its own, and ' +
    'states a beam over events of one part. The beam is cut at the change.',
  hairpin:
    'A hairpin runs over a change of instrument. MNX gives each instrument a part of its own, and ' +
    'the part holds a hairpin only while it plays. The hairpin is cut at the change.',
  ottava:
    'An octave shift runs over a change of instrument. MNX gives each instrument a part of its ' +
    'own, and states an octave shift over events of one part. The octave shift is cut at the ' +
    'change.',
}

/** Reports a mark of a kind that the start of a stretch cuts. */
type Report = (kind: keyof typeof MESSAGES, stretch: number) => void

/** An event of the part, and where it is. */
interface PlacedEvent {
  readonly at: SpanStop
  /** The staves its notes stand on, or its own where it rests. */
  readonly staves: ReadonlySet<number>
}

/** The measures with each mark over a change cut there, and the change reported. */
export function cutMarks(
  measures: readonly Measure[],
  stretches: Stretches,
  warnings: WarningCollector,
): Measure[] {
  const reported = new Set<string>()
  const report: Report = (kind, stretch) => {
    const { start } = stretches.get(stretch)
    const key = `${kind} ${String(stretch)}`
    if (reported.has(key)) return
    reported.add(key)
    const message = MESSAGES[kind]
    const code = 'unrepresentable:instrument-change'
    warnings.add(code, message, start.context, start.element)
  }

  const { events, measureOf, ends } = placeEvents(measures, stretches)
  const beams = measures.map((): Beam[] => [])
  const dynamics = measures.map((): Dynamic[] => [])
  const ottavas = measures.map((): Ottava[] => [])
  const sequences = measures.map((): Sequence[] => [])
  measures.forEach((measure, index) => {
    sequences[index] = changeEvents(measure.sequences, (event) =>
      changeNotes(event, (note) => ({ ...note, ties: tiesKept(note, stretches, report) })),
    )
    for (const beam of measure.beams) {
      for (const piece of cutBeam(beam, stretches, report)) {
        beams[measureOf.get(piece.events[0] as string) as number]?.push(piece)
      }
    }
    for (const dynamic of measure.dynamics) {
      const pieces: [number, Dynamic][] =
        dynamic.kind === 'gradual'
          ? cutHairpin(dynamic, index, ends[index], stretches, report)
          : [[index, dynamic]]
      for (const [at, piece] of pieces) dynamics[at]?.push(piece)
    }
    for (const ottava of measure.ottavas) {
      for (const [at, piece] of cutOttava(ottava, index, events, stretches, report)) {
        ottavas[at]?.push(piece)
      }
    }
  })
  return measures.map((measure, index) => ({
    ...measure,
    sequences: sequences[index] as Sequence[],
    beams: beams[index] as Beam[],
    dynamics: dynamics[index] as Dynamic[],
    ottavas: ottavas[index] as Ottava[],
  }))
}

/**
 * The events of each stretch, the measure of each event by its id, and the
 * point each measure's notes and rests end at. A rest that fills its measure
 * states no length.
 */
function placeEvents(
  measures: readonly Measure[],
  stretches: Stretches,
): {
  events: PlacedEvent[][]
  measureOf: ReadonlyMap<string, number>
  ends: (Fraction | undefined)[]
} {
  const events: PlacedEvent[][] = []
  const measureOf = new Map<string, number>()
  const ends = measures.map(({ sequences }) => {
    if (sequences.some(({ fullMeasure }) => fullMeasure !== undefined)) return undefined
    const lengths = sequences.map(({ content }) =>
      content.reduce((sum, item) => addFractions(sum, itemLength(item)), fraction(0)),
    )
    return lengths.reduce(
      (one, other) => (compareFractions(one, other) > 0 ? one : other),
      fraction(0),
    )
  })
  measures.forEach(({ sequences }, measure) => {
    for (const { content, staff: ofVoice = 1 } of sequences) {
      const place = (event: Event, stretch: number, position: Fraction, grace?: number) => {
        measureOf.set(event.id, measure)
        const at = { measure, position, ...(grace !== undefined ? { graceIndex: grace } : {}) }
        ;(events[stretch] ??= []).push({ at, staves: stavesOf(event, event.staff ?? ofVoice) })
      }
      // `scale` is the time an item takes for the time it is written with.
      const walk = (
        items: readonly SequenceItem[],
        from: Fraction,
        scale: Fraction,
        within?: number,
      ): void => {
        let position = from
        for (const item of items) {
          const stretch = within ?? stretches.ofItem(item, measure, position)
          if (item.kind === 'event') {
            place(item, stretch, position)
          } else if (item.kind === 'grace') {
            item.content.forEach((event, index) => {
              place(event, stretch, position, item.content.length - index)
            })
          } else if (item.kind !== 'space') {
            walk(item.content, position, multiplyFractions(scale, scaleOf(item)), stretch)
          }
          position = addFractions(position, multiplyFractions(itemLength(item), scale))
        }
      }
      walk(content, fraction(0), fraction(1))
    }
  })
  return { events, measureOf, ends }
}

/** The staves the notes of an event stand on, where the event is on `staff`. */
function stavesOf(event: Event, staff: number): Set<number> {
  if (event.body.kind === 'rest') return new Set([staff])
  return new Set([...event.body.notes, ...event.body.kitNotes].map((note) => note.staff ?? staff))
}

/** The time the content of a bracket takes for the time it is written with. */
function scaleOf(item: Tuplet | MultiNoteTremolo): Fraction {
  // Each note of a two-note tremolo is written with the length of the pair.
  if (item.kind === 'multiNoteTremolo') return fraction(1, item.content.length)
  return divideFractions(lengthOfQuantity(item.outer), lengthOfQuantity(item.inner))
}

/** The ties of a note, without those that end on a note of another instrument. */
function tiesKept(note: TieTarget, stretches: Stretches, report: Report): Tie[] {
  return note.ties.filter((tie) => {
    if (tie.kind !== 'target') return true
    const from = stretches.ofNote(note.id)
    const to = stretches.ofNote(tie.target)
    if (stretches.instrumentOf(from) === stretches.instrumentOf(to)) return true
    report('tie', Math.max(from, to))
    return false
  })
}

/** The pieces of a beam, one for each stretch that holds two of its events or more. */
function cutBeam(beam: Beam, stretches: Stretches, report: Report): Beam[] {
  const pieces = new Map<number, Set<string>>()
  for (const event of beam.events) {
    const stretch = stretches.ofEvent(event)
    const piece = pieces.get(stretch) ?? new Set()
    if (piece.size === 0 && pieces.size > 0) report('beam', stretch)
    pieces.set(stretch, piece.add(event))
  }
  if (pieces.size === 1) return [beam]
  return [...pieces.values()].flatMap((kept) => (kept.size > 1 ? [narrowed(beam, kept)] : []))
}

/** A beam over some of its events. A beam inside it that keeps one event is a hook. */
function narrowed(beam: Beam, kept: ReadonlySet<string>): Beam {
  return {
    ...beam,
    events: beam.events.filter((event) => kept.has(event)),
    beams: beam.beams
      .map((inner) => narrowed(inner, kept))
      .filter(({ events }) => events.length > 0),
  }
}

/** The pieces of a hairpin, one for each stretch it runs through, with their measures. */
function cutHairpin(
  hairpin: GradualDynamic,
  index: number,
  measureEnd: Fraction | undefined,
  stretches: Stretches,
  report: Report,
): [number, GradualDynamic][] {
  const { end } = hairpin
  let first = stretches.ofMark(index, hairpin)
  let start: SpanStop = { measure: index, ...placeOf(hairpin) }
  let last = stretches.ofMark(end.measure, end)
  // One that ends where the next instrument starts ends with the one before.
  const { measure, position, graceIndex: entersAt } = stretches.get(last)
  if (
    end.graceIndex === entersAt &&
    measure === end.measure &&
    compareFractions(position, end.position) === 0
  ) {
    last -= 1
  }
  // One written at the barline the next instrument starts at starts with it, unless
  // grace notes of the one before stand after it in its voice.
  const next = first < last ? stretches.get(first + 1) : undefined
  if (
    next?.measure === index + 1 &&
    isZero(next.position) &&
    next.graceIndex === undefined &&
    measureEnd !== undefined &&
    compareFractions(hairpin.position, measureEnd) >= 0 &&
    !hairpin.graceIndex
  ) {
    first += 1
    start = startOf(next)
  }
  const { graceIndex: _, ...unplaced } = hairpin
  if (last <= first) return [[start.measure, { ...unplaced, ...placeOf(start) }]]

  const { value, prefix, suffix, staffEnd, ...drawn } = unplaced
  const pieces: [number, GradualDynamic][] = []
  for (let stretch = first; stretch <= last; stretch += 1) {
    const opens = stretches.get(stretch)
    if (stretch > first) report('hairpin', stretch)
    const from = stretch === first ? start : startOf(opens)
    pieces.push([
      from.measure,
      {
        ...drawn,
        ...placeOf(from),
        ...(stretch === first
          ? {
              ...(value !== undefined ? { value } : {}),
              ...(prefix !== undefined ? { prefix } : {}),
            }
          : {}),
        ...(stretch === last
          ? {
              ...(suffix !== undefined ? { suffix } : {}),
              ...(staffEnd !== undefined ? { staffEnd } : {}),
              end,
            }
          : { end: startOf(stretches.get(stretch + 1)) }),
      },
    ])
  }
  return pieces
}

type Place = Pick<SpanStop, 'position' | 'graceIndex'>

const placeOf = ({ position, graceIndex }: Place): Place => ({
  position,
  ...(graceIndex !== undefined ? { graceIndex } : {}),
})

const startOf = (stretch: InstrumentStretch): SpanStop => ({
  measure: stretch.measure,
  ...placeOf(stretch),
})

/** The pieces of an octave shift, one for each stretch it covers an event of, with their measures. */
function cutOttava(
  ottava: Ottava,
  index: number,
  events: readonly (readonly PlacedEvent[] | undefined)[],
  stretches: Stretches,
  report: Report,
): [number, Ottava][] {
  const { graceIndex: _, ...unplaced } = ottava
  const start: SpanStop = { measure: index, ...placeOf(ottava) }
  const first = stretches.ofMark(index, ottava)
  const last = stretches.at(ottava.end.measure, ottava.end.position, ottava.end.graceIndex)
  if (first === last) return [[index, ottava]]

  const pieces: [number, Ottava][] = []
  for (let stretch = first; stretch <= last; stretch += 1) {
    const onStaff = (events[stretch] ?? [])
      .filter(({ staves }) => staves.has(ottava.staff ?? 1))
      .map(({ at }) => at)
    const covered = onStaff
      .filter((at) => comparePlaces(at, start) > 0 || standsBy(at, start))
      .sort((one, other) => comparePlaces(one, other) || graceOrder(one, other))
    const [opens] = covered
    const closes = covered.at(-1)
    if (opens === undefined || closes === undefined) continue
    if (pieces.length > 0) report('ottava', stretch)
    const change = startOf(stretches.get(stretch))
    const from =
      stretch === first
        ? start
        : { position: opens.position, ...(comparePlaces(opens, change) === 0 ? change : {}) }
    const at = stretch === first ? index : opens.measure
    // Grace notes stand before the last event, so the end has to say which it is.
    const onGraced = onStaff.some(
      (at) => comparePlaces(at, closes) === 0 && at.graceIndex !== undefined,
    )
    const end = stretch === last ? ottava.end : onGraced ? { graceIndex: 0, ...closes } : closes
    pieces.push([at, { ...unplaced, ...placeOf(from), end }])
  }
  // Over no event of its staff, it is kept where it starts and draws nothing.
  if (pieces.length === 0) {
    report('ottava', last)
    const end = { ...start }
    settleGraceIndex(end)
    return [[index, { ...ottava, end }]]
  }
  return pieces
}

const comparePlaces = (one: SpanStop, other: SpanStop): number =>
  one.measure - other.measure || compareFractions(one.position, other.position)

/** Whether an event stands at a start, and not before it among the grace notes there. */
const standsBy = (event: SpanStop, start: SpanStop): boolean =>
  comparePlaces(event, start) === 0 && (event.graceIndex ?? 0) <= (start.graceIndex ?? Infinity)

/** Grace notes count back from the note after them. */
const graceOrder = (one: SpanStop, other: SpanStop): number =>
  (other.graceIndex ?? 0) - (one.graceIndex ?? 0)
