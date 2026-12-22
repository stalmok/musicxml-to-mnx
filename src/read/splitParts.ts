// Splitting a part that changes instrument into a part for each instrument,
// joined by a performer. Each part holds the music of the measures its
// instrument plays, and rests in the others. MNX lets the clefs, line counts
// and string tunings stand in every part, so each part holds them all.

import type {
  Beam,
  InstrumentChange,
  KitComponent,
  Measure,
  Part,
  Performer,
  Score,
  Sequence,
  SequenceItem,
  SpanStop,
} from '../model/score.js'
import { renamedId } from '../ids.js'
import type { PlayedInstruments } from './instrumentChanges.js'
import { respellPastFlip } from './transposition.js'

/** What the measures of one part refer to, and the measure that holds each id. */
interface References {
  /** The measure each event and note stands in, by its id. */
  readonly held: ReadonlyMap<string, number>
  /** Each id a measure refers to. */
  readonly named: readonly { from: number; id: string }[]
}

function referencesOf(measures: readonly Measure[]): References {
  const held = new Map<string, number>()
  const named: { from: number; id: string }[] = []

  measures.forEach((measure, from) => {
    const name = (id: string | undefined) => {
      if (id !== undefined) named.push({ from, id })
    }
    const walk = (items: readonly SequenceItem[]): void => {
      for (const item of items) {
        if (item.kind === 'space') continue
        if (item.kind !== 'event') {
          walk(item.content)
          continue
        }
        held.set(item.id, from)
        for (const slur of item.slurs) name(slur.target)
        for (const lyric of item.lyrics.values()) name(lyric.extender?.target)
        if (item.body.kind === 'rest') continue
        for (const note of [...item.body.notes, ...item.body.kitNotes]) {
          held.set(note.id, from)
          for (const tie of note.ties) if (tie.kind === 'target') name(tie.target)
        }
      }
    }
    const fromBeams = (beams: readonly Beam[]): void => {
      for (const beam of beams) {
        for (const id of beam.events) name(id)
        fromBeams(beam.beams)
      }
    }
    for (const { content } of measure.sequences) walk(content)
    fromBeams(measure.beams)
  })
  return { held, named }
}

/** Whether a tie, slur, beam or other mark runs from one instrument to another. */
export function runsOverChange(
  measures: readonly Measure[],
  { byMeasure }: PlayedInstruments,
): boolean {
  // A measure's stretch of measures on one instrument. A later stretch on the
  // same instrument is another one.
  let stretch = 0
  const stretches = byMeasure.map((place, index) => {
    if (index > 0 && byMeasure[index - 1] !== place) stretch += 1
    return stretch
  })
  const apart = (from: number, to: number) => stretches[from] !== stretches[to]

  const { held, named } = referencesOf(measures)
  if (named.some(({ from, id }) => apart(from, held.get(id) ?? from))) return true

  // A hairpin that ends where a measure begins ends with the measure before.
  // An octave shift ends on the last event it covers.
  const lastOf = ({ measure, position, graceIndex }: SpanStop) =>
    position.num === 0 && graceIndex === undefined ? measure - 1 : measure
  return measures.some((measure, index) => {
    const repeated = measure.measureRepeat ?? 0
    return (
      measure.ottavas.some(({ end }) => apart(index, end.measure)) ||
      measure.dynamics.some(
        (dynamic) =>
          dynamic.kind === 'gradual' && apart(index, Math.max(index, lastOf(dynamic.end))),
      ) ||
      (repeated > 0 && (apart(index, index - repeated) || apart(index, index + repeated - 1)))
    )
  })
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
    const { instruments, byMeasure, flips } = split
    const ids = instruments.map((_, place) => (place === 0 ? part.id : nextId()))
    const changes = byMeasure.flatMap((place, measure) =>
      measure > 0 && byMeasure[measure - 1] === place
        ? []
        : [{ part: ids[place] as string, measure }],
    )
    // A split has two instruments or more, and each plays a measure.
    performers.push({
      name: part.name,
      shortName: part.shortName,
      parts: ids as [string, string, ...string[]],
      instrumentChanges: changes as [InstrumentChange, InstrumentChange, ...InstrumentChange[]],
    })
    return instruments.map(({ transposition, name }, place): Part => {
      const measures = part.measures.map((measure, at) =>
        byMeasure[at] === place ? measure : restingMeasure(measure, part.staves),
      )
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
