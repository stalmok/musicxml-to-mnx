// The parts of a document as the source writes them. MusicXML writes a player
// who changes instrument as one part. MNX gives each instrument a part, and a
// performer says which one plays from where.

import type {
  MNXDocument,
  MNXMeasureRhythmicPosition,
  MNXPart,
  MNXPartMeasure,
  MNXRhythmicPosition,
  MNXSequence,
  MNXSequenceItem,
  MNXSystemLayoutContent,
} from '../../src/index.js'
import { sounding } from './noteLengths.js'

type Performer = NonNullable<MNXDocument['performers']>[number]

function measureIndexes(document: MNXDocument): Map<string, number> {
  return new Map(
    document.global.measures.flatMap(({ id }, index) =>
      id === undefined ? [] : [[id, index] as const],
    ),
  )
}

/** A point of a measure. The grace notes at a point stand before the note there. */
interface Point {
  fraction: number
  /** Whether it stands after the grace notes there. */
  afterGrace: boolean
}

const START: Point = { fraction: 0, afterGrace: false }

const pointOf = ({ fraction, graceIndex }: MNXRhythmicPosition): Point => ({
  fraction: fraction[0] / fraction[1],
  afterGrace: graceIndex === 0,
})

// Closer than any two notes of a score.
const SETTLED = 1e-9

const comparePoints = (one: Point, other: Point): number =>
  Math.abs(one.fraction - other.fraction) > SETTLED
    ? one.fraction - other.fraction
    : Number(one.afterGrace) - Number(other.afterGrace)

/** A point of the score. */
interface Place extends Point {
  measure: number
}

const comparePlaces = (one: Place, other: Place): number =>
  one.measure === other.measure ? comparePoints(one, other) : one.measure - other.measure

/** A range in which a staff draws other parts than its layout names. */
interface Change {
  from: Place
  to: Place
  parts: ReadonlySet<string>
}

/** The part a performer plays from a point of each measure on, in the order stated. */
interface Played {
  part: string
  from: Point
}

/** The parts each performer plays in each measure. The first plays from its start. */
function playedBy(document: MNXDocument, performer: Performer): Played[][] {
  const indexes = measureIndexes(document)
  const measures = document.global.measures.map((): Played[] => [])
  for (const { part, location } of performer.instrumentChanges ?? []) {
    measures[indexes.get(location.measure) ?? -1]?.push({ part, from: pointOf(location.position) })
  }
  let last: string | undefined
  return measures.map((changes) => {
    const opens = changes.some(({ from }) => comparePoints(from, START) === 0)
    const played = opens || last === undefined ? changes : [{ part: last, from: START }, ...changes]
    last = played.at(-1)?.part ?? last
    return played
  })
}

/**
 * The part of the output that plays the start of each measure of each part of
 * the source, by the source part's place in the score.
 */
export function partPlaying(
  document: MNXDocument,
): (part: number, measure: number) => MNXPart | undefined {
  const byId = new Map(document.parts.map((part) => [part.id, part]))
  const performers = document.performers ?? []
  const later = new Set(performers.flatMap(({ parts }) => parts.slice(1)))
  const sources = document.parts
    .filter(({ id }) => id === undefined || !later.has(id))
    .map((part) => {
      const performer = performers.find(({ parts }) => parts[0] === part.id)
      const played = performer && playedBy(document, performer)
      return (measure: number) => (played ? byId.get(played[measure]?.[0]?.part) : part)
    })
  return (part, measure) => sources[part]?.(measure)
}

/**
 * The document with the parts of each performer joined into one, as the
 * source writes them. The joined part has the name of the first, and the kits
 * of all of them.
 */
export function asWritten(document: MNXDocument): MNXDocument {
  const { performers, ...rest } = document
  if (performers === undefined) return document
  const playing = partPlaying(document)
  const later = new Set(performers.flatMap(({ parts }) => parts.slice(1)))
  const parts = document.parts.filter(({ id }) => id === undefined || !later.has(id))
  return {
    ...rest,
    parts: parts.map((part, index) => {
      const performer = performers.find(({ parts: [first] }) => first === part.id)
      const ids: readonly (string | undefined)[] = performer?.parts ?? []
      const played = performer && playedBy(document, performer)
      const kits = document.parts.filter(({ id }) => ids.includes(id)).map(({ kit }) => kit)
      const kit = Object.assign({}, part.kit, ...kits) as NonNullable<MNXPart['kit']>
      return {
        ...part,
        ...(Object.keys(kit).length > 0 ? { kit } : {}),
        measures: part.measures.map((measure, at) => {
          const active = new Set<string | undefined>(played?.[at]?.map((one) => one.part))
          if (active.size < 2) return playing(index, at)?.measures[at] ?? measure
          return joined(
            document.parts.flatMap(({ id, measures }) =>
              active.has(id) ? (measures[at] ?? []) : [],
            ),
          )
        }),
      }
    }),
  }
}

/** One measure from what each part of a performer holds of it. */
function joined(measures: readonly MNXPartMeasure[]): MNXPartMeasure {
  const voices = new Map<string, { sequence: MNXSequence; items: [number, MNXSequenceItem][] }>()
  for (const { sequences } of measures) {
    for (const sequence of sequences) {
      const key = JSON.stringify([sequence.voice, sequence.staff])
      const voice = voices.get(key) ?? { sequence, items: [] }
      voices.set(key, voice)
      let at = 0
      for (const item of sequence.content) {
        if (item.type !== 'space') voice.items.push([at, item])
        at += sounding(item)
      }
    }
  }
  return {
    ...measures[0],
    ...Object.fromEntries(
      (['arpeggios', 'beams', 'dynamics', 'ottavas', 'text'] as const).flatMap((marks) => {
        const found = measures.flatMap((measure) => [...(measure[marks] ?? [])])
        return found.length > 0 ? [[marks, found]] : []
      }),
    ),
    sequences: [...voices.values()].map(({ sequence, items }) => {
      const content: MNXSequenceItem[] = []
      let reached = 0
      // The items of two parts at one point are a grace group and what follows it.
      for (const [at, item] of items.sort(([one], [other]) => one - other)) {
        if (at - reached > SETTLED) content.push(spaceOf(at - reached))
        content.push(item)
        reached = at + sounding(item)
      }
      return { ...sequence, content }
    }),
  }
}

// Every length is a sum of note values and tuplets of them.
const FINEST = 1024 * 3 * 5 * 7 * 11 * 13

const spaceOf = (length: number): MNXSequenceItem => ({
  type: 'space',
  duration: [Math.round(length * FINEST), FINEST],
})

const isSilent = (item: MNXSequenceItem): boolean =>
  'content' in item
    ? item.content.every(isSilent)
    : item.type === 'space' || !(item.notes ?? item.kitNotes)

/**
 * The points of a measure where a part holds something other than rests and
 * what MNX lets stand in any part, each as the time it takes.
 */
function musicIn(measure: MNXPartMeasure): { from: Point; to: number }[] {
  // A beam and an arpeggio name their events and notes, and the check of
  // references holds those to the part.
  const { sequences, clefs, staffConfigs, stringConfigs, beams, arpeggios, ...marks } = measure
  const music: { from: Point; to: number }[] = []
  for (const { content } of sequences) {
    let at = 0
    for (const item of content) {
      const to = at + sounding(item)
      const from = { fraction: at, afterGrace: item.type !== 'grace' }
      if (!isSilent(item)) music.push({ from, to })
      at = to
    }
  }
  for (const mark of Object.values(marks).flat() as { position?: MNXRhythmicPosition }[]) {
    // A mark with no position stands for the whole measure, at its start.
    const from = mark.position ? pointOf(mark.position) : START
    music.push({ from, to: from.fraction })
  }
  return music
}

/**
 * What a document says of its performers that MNX does not allow, as short
 * descriptions: a performer who does not start with the score, changes that
 * are out of order, a part played by two performers, or a part that holds
 * music while another is played. Also a part whose measures no staff draws,
 * and a staff change outside its system. The schema does not check these.
 */
export function performerFaults(document: MNXDocument): string[] {
  const faults: string[] = []
  const indexes = measureIndexes(document)
  const players = new Map<string, number>()

  const systems = (document.scores ?? []).flatMap(({ layout, pages }) =>
    (pages ?? []).flatMap((page) =>
      page.systems.map((system) => ({ ...system, layout: system.layout ?? layout })),
    ),
  )
  // The layout each measure is drawn by. A document states one score.
  const drawnBy = document.global.measures.map(
    (_, at) =>
      systems.filter(({ measure }) => (indexes.get(measure) ?? NaN) <= at).at(-1)?.layout ??
      document.scores?.[0]?.layout,
  )

  // The parts each staff of a layout draws in each measure the layout draws,
  // and the ranges in which it draws others.
  const staves: { id: string | undefined; drawn: Set<string>[]; changes: Change[] }[] = []
  const fromLayout = (content: MNXSystemLayoutContent, layout: string | undefined): void => {
    for (const item of content) {
      if (item.type === 'group') {
        fromLayout(item.content, layout)
        continue
      }
      const drawn = drawnBy.map(
        (id) => new Set(id === layout ? item.sources.map(({ part }) => part) : []),
      )
      staves.push({ id: item.id, drawn, changes: [] })
    }
  }
  for (const { id, content } of document.layouts ?? []) fromLayout(content, id)
  const placeOf = ({ measure, position }: MNXMeasureRhythmicPosition): Place => ({
    measure: indexes.get(measure) ?? NaN,
    ...pointOf(position),
  })
  systems.forEach((system, index) => {
    const opens = { measure: indexes.get(system.measure) ?? NaN, ...START }
    const next = systems[index + 1]
    const count = document.global.measures.length
    const closes = { measure: next ? (indexes.get(next.measure) ?? NaN) : count, ...START }
    for (const { staff, start, end, sources } of system.staffChanges ?? []) {
      const from = placeOf(start)
      const to = end ? placeOf(end) : closes
      const inside =
        comparePlaces(opens, from) <= 0 &&
        comparePlaces(from, to) < 0 &&
        comparePlaces(to, closes) <= 0
      if (!inside || (end !== undefined && comparePlaces(to, closes) === 0)) {
        faults.push(`a staff change of ${staff} is outside its system`)
      }
      const parts = new Set(sources.map(({ part }) => part))
      staves.find(({ id }) => id === staff)?.changes.push({ from, to, parts })
    }
  })
  const stavesDrawing = (part: string, at: Place): number =>
    staves.filter(({ drawn, changes }) => {
      const change = changes
        .filter(({ from, to }) => comparePlaces(from, at) <= 0 && comparePlaces(at, to) < 0)
        .at(-1)
      return (change?.parts ?? drawn[at.measure])?.has(part)
    }).length

  for (const [index, performer] of (document.performers ?? []).entries()) {
    const where = `performer ${String(index + 1)}`
    for (const part of performer.parts) players.set(part, (players.get(part) ?? 0) + 1)
    const at = (performer.instrumentChanges ?? []).map(({ location, part }) => {
      if (!performer.parts.includes(part)) faults.push(`${where} changes to a part of another`)
      return placeOf(location)
    })
    if (!at[0] || comparePlaces(at[0], { measure: 0, ...START }) !== 0) {
      faults.push(`${where} does not start with the score`)
    }
    if (
      at.some((place, change) => change > 0 && !(comparePlaces(at[change - 1] ?? place, place) < 0))
    ) {
      faults.push(`${where} changes instrument out of order`)
    }
    const played = playedBy(document, performer)
    for (const part of document.parts) {
      if (part.id === undefined || !performer.parts.includes(part.id)) continue
      const { id } = part
      part.measures.forEach((measure, measureIndex) => {
        const place = `part ${id} measure ${String(measureIndex + 1)}`
        const stretches = (played[measureIndex] ?? []).map(
          ({ part: playing, from }, stretch, all) => ({
            active: playing === id,
            from,
            to: all[stretch + 1]?.from,
          }),
        )
        const music = musicIn(measure)
        const alone = music.every((one) =>
          stretches.some(
            ({ active, from, to }) =>
              active &&
              comparePoints(from, one.from) <= 0 &&
              (!to || (comparePoints(one.from, to) < 0 && one.to <= to.fraction + SETTLED)),
          ),
        )
        if (!alone) faults.push(`${place} holds music while another plays`)
        // A staff can change what it draws where no stretch starts.
        const within = staves
          .flatMap(({ changes }) => changes.map(({ to }) => to))
          .filter((to) => to.measure === measureIndex)
          .map((from) => ({
            from,
            active: stretches.filter((one) => comparePoints(one.from, from) <= 0).at(-1)?.active,
          }))
        for (const { active, from } of [...stretches, ...within]) {
          const drawn = stavesDrawing(id, { measure: measureIndex, ...from })
          if (drawn !== (active ? (part.staves ?? 1) : 0)) {
            faults.push(`${place} is drawn on ${String(drawn)} staves`)
          }
        }
      })
    }
  }
  for (const [part, count] of players) {
    if (count > 1) faults.push(`part ${part} is played by ${String(count)} performers`)
  }
  return faults
}
