// Splitting a part that changes instrument into a part for each instrument,
// joined by a performer. Each part holds the music its instrument plays, and
// rests in the measures of the others. MNX lets the clefs, line counts and
// string tunings stand in every part, so each part holds them all.

import type {
  InstrumentChange,
  KitComponent,
  Measure,
  Part,
  Performer,
  Score,
  Sequence,
  SequenceItem,
} from '../model/score.js'
import { addFractions, compareFractions, fraction, isZero } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import { renamedId } from '../ids.js'
import type { WarningCollector } from './collector.js'
import { cutMarks } from './cutMarks.js'
import type { InstrumentStretch, PlayedInstruments } from './instrumentChanges.js'
import { itemLength, notesIn } from './sequenceItems.js'
import { Stretches } from './stretches.js'
import { respellPastFlip } from './transposition.js'

/**
 * The stretches a part is split at, or nothing where it cannot be split. Each
 * item and each measure repeat has to stay on one instrument, and a tuplet with
 * notes has to stand inside the stretch of its instrument. A stretch whose
 * first note is in a tuplet starts where the tuplet does, which can be on a
 * rest.
 */
export function splitAt(
  measures: readonly Measure[],
  played: PlayedInstruments,
): PlayedInstruments | undefined {
  const stretches = new Stretches(played)
  const starts = new Map<number, Fraction>()
  const spans: {
    stretch: number
    measure: number
    from: Fraction
    to: Fraction
    grace: boolean
  }[] = []
  const stay = measures.every(({ sequences, measureRepeat = 0 }, measure) => {
    if (
      measureRepeat > 0 &&
      stretches.opening(measure - measureRepeat) !== stretches.closing(measure + measureRepeat - 1)
    ) {
      return false
    }
    if (stretches.opening(measure) === stretches.closing(measure)) return true
    return sequences.every(({ content }) => {
      let to = fraction(0)
      return content.every((item) => {
        const from = to
        to = addFractions(from, itemLength(item))
        const [stretch, ...others] = new Set(
          notesIn(item).map(({ id }) => played.stretchOf.get(id) as number),
        )
        if (stretch === undefined) return true
        spans.push({ stretch, measure, from, to, grace: item.kind === 'grace' })
        const start = starts.get(stretch) ?? stretches.get(stretch).position
        if (stretches.get(stretch).measure === measure && compareFractions(from, start) < 0) {
          starts.set(stretch, from)
        }
        return others.length === 0
      })
    })
  })
  if (!stay) return undefined

  const settled = played.stretches.map((stretch, index): InstrumentStretch => {
    const position = starts.get(index)
    if (position === undefined) return stretch
    const { instrument, measure, start } = stretch
    // The grace notes of the instrument before can stand where the tuplet starts.
    const afterGrace = spans.some(
      (span) =>
        span.grace &&
        span.stretch === index - 1 &&
        span.measure === measure &&
        compareFractions(span.from, position) === 0,
    )
    return { instrument, measure, position, start, ...(afterGrace ? { graceIndex: 0 } : {}) }
  })
  const inside = spans.every(({ stretch, measure, to }) => {
    const next = settled[stretch + 1]
    return next?.measure !== measure || compareFractions(to, next.position) <= 0
  })
  return inside ? { ...played, stretches: settled } : undefined
}

/** How one part of the score is split, or nothing where it is not. */
export type Split = (PlayedInstruments & { flips: readonly (number | undefined)[] }) | undefined

/**
 * The score with each part that has a split divided, in the order of its
 * parts. The first instrument keeps the part's id and names. `concertKeys` is
 * the key in force at each measure, in fifths.
 */
export function splitParts(
  score: Score,
  splits: readonly Split[],
  concertKeys: readonly number[],
  warnings: WarningCollector,
): Score {
  const taken = new Set(score.parts.map(({ id }) => id))
  let counter = 0
  const nextId = (): string => {
    let id: string
    do {
      counter += 1
      id = renamedId('part', counter)
    } while (taken.has(id))
    return id
  }

  const performers: Performer[] = []
  const parts = score.parts.flatMap((part, index) => {
    const split = splits[index]
    if (split === undefined) return [part]
    const { instruments, flips } = split
    const ids = instruments.map((_, place) => (place === 0 ? part.id : nextId()))
    const changes = split.stretches.map(
      ({ instrument, measure, position, graceIndex }): InstrumentChange => ({
        part: ids[instrument] as string,
        at: { measure, position, ...(graceIndex !== undefined ? { graceIndex } : {}) },
      }),
    )
    // A split has two instruments or more, and each plays a stretch.
    performers.push({
      name: part.name,
      shortName: part.shortName,
      parts: ids as [string, string, ...string[]],
      instrumentChanges: changes as [InstrumentChange, InstrumentChange, ...InstrumentChange[]],
    })
    const stretches = new Stretches(split)
    const cut = cutMarks(part.measures, stretches, warnings)
    return instruments.map(({ transposition, name }, place): Part => {
      const measures = cut.map((measure, at) => measureOf(measure, at, place, stretches, part))
      const keyFifthsFlipAt = flips[place]
      return {
        ...part,
        id: ids[place] as string,
        ...(place > 0 && name !== undefined ? { name, shortName: undefined } : {}),
        kit: struckKit(part.kit, measures),
        transposition: transposition && { ...transposition, keyFifthsFlipAt },
        measures:
          transposition && keyFifthsFlipAt !== undefined
            ? respellPastFlip(measures, transposition, keyFifthsFlipAt, concertKeys)
            : measures,
      }
    })
  })
  return performers.length > 0 ? { ...score, parts, performers } : score
}

/** A measure as the part of one instrument holds it. */
function measureOf(
  measure: Measure,
  index: number,
  instrument: number,
  stretches: Stretches,
  { staves }: Part,
): Measure {
  const opening = stretches.opening(index)
  const closing = stretches.closing(index)
  const plays = (stretch: number) => stretches.instrumentOf(stretch) === instrument
  if (opening === closing) return plays(opening) ? measure : restingMeasure(measure, staves)
  let playsHere = false
  for (let stretch = opening; stretch <= closing; stretch += 1) playsHere ||= plays(stretch)
  if (!playsHere) return restingMeasure(measure, staves)

  const stands = (mark: Parameters<Stretches['ofMark']>[1]) => plays(stretches.ofMark(index, mark))
  return {
    ...measure,
    sequences: measure.sequences.flatMap((sequence): Sequence[] => {
      // A voice that rests through the measure stays with the first instrument.
      if (sequence.fullMeasure) return plays(opening) ? [sequence] : []
      const content = playedItems(sequence.content, index, stretches, plays)
      return content.length > 0 ? [{ ...sequence, content }] : []
    }),
    beams: measure.beams.filter(({ events: [first] }) => plays(stretches.ofEvent(first as string))),
    dynamics: measure.dynamics.filter(stands),
    arpeggios: measure.arpeggios.filter(({ span }) => plays(stretches.ofNote(span.start))),
    ottavas: measure.ottavas.filter(stands),
    texts: measure.texts.filter(stands),
  }
}

/** The items of a voice that stand in the stretches given, and a space for each gap before one. */
function playedItems(
  items: readonly SequenceItem[],
  measure: number,
  stretches: Stretches,
  plays: (stretch: number) => boolean,
): SequenceItem[] {
  const kept: SequenceItem[] = []
  let position = fraction(0)
  let gap = fraction(0)
  for (const item of items) {
    const length = itemLength(item)
    if (item.kind !== 'space' && plays(stretches.ofItem(item, measure, position))) {
      if (!isZero(gap)) kept.push({ kind: 'space', duration: gap })
      gap = fraction(0)
      kept.push(item)
    } else {
      gap = addFractions(gap, length)
    }
    position = addFractions(position, length)
  }
  return kept
}

/** A measure as the parts of the instruments that do not play in it hold it. */
function restingMeasure({ clefs, staffConfigs, stringConfigs }: Measure, staves: number): Measure {
  const rest = (staff: number | undefined): Sequence => ({
    voice: undefined,
    staff,
    content: [],
    fullMeasure: { visualDuration: undefined, fermata: undefined, staffPosition: undefined },
  })
  return {
    clefs,
    staffConfigs,
    stringConfigs,
    beams: [],
    dynamics: [],
    arpeggios: [],
    ottavas: [],
    texts: [],
    measureRepeat: undefined,
    sequences:
      staves > 1
        ? Array.from({ length: staves }, (_, index) => rest(index + 1))
        : [rest(undefined)],
  }
}

/** The components of a kit that the measures strike. */
function struckKit(
  kit: ReadonlyMap<string, KitComponent>,
  measures: readonly Measure[],
): ReadonlyMap<string, KitComponent> {
  const struck = new Set<string>()
  const walk = (items: readonly SequenceItem[]): void => {
    for (const item of items) {
      if (item.kind === 'event' && item.body.kind === 'notes') {
        for (const { component } of item.body.kitNotes) struck.add(component)
      } else if ('content' in item) {
        walk(item.content)
      }
    }
  }
  for (const { sequences } of measures) for (const { content } of sequences) walk(content)
  return new Map([...kit].filter(([key]) => struck.has(key)))
}
