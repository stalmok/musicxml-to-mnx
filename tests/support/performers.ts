// The parts of a document as the source writes them. MusicXML writes a player
// who changes instrument as one part. MNX gives each instrument a part, and a
// performer says which one plays from where. Every change here is at the start
// of a measure.

import type {
  MNXDocument,
  MNXPart,
  MNXPartMeasure,
  MNXSystemLayoutContent,
} from '../../src/index.js'

type Performer = NonNullable<MNXDocument['performers']>[number]

function measureIndexes(document: MNXDocument): Map<string, number> {
  return new Map(
    document.global.measures.flatMap(({ id }, index) =>
      id === undefined ? [] : [[id, index] as const],
    ),
  )
}

/** The part each performer plays in each measure, by its id. */
function playedBy(document: MNXDocument, performer: Performer): (string | undefined)[] {
  const indexes = measureIndexes(document)
  const starts = (performer.instrumentChanges ?? []).map(({ part, location }) => ({
    part,
    from: indexes.get(location.measure) ?? Infinity,
  }))
  return document.global.measures.map(
    (_, measure) => starts.filter(({ from }) => from <= measure).at(-1)?.part,
  )
}

/**
 * The part of the output that plays each measure of each part of the source,
 * by the source part's place in the score.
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
      return (measure: number) => (played ? byId.get(played[measure]) : part)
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
      const ids: readonly (string | undefined)[] =
        performers.find((performer) => performer.parts[0] === part.id)?.parts ?? []
      const kits = document.parts.filter(({ id }) => ids.includes(id)).map(({ kit }) => kit)
      const kit = Object.assign({}, part.kit, ...kits) as NonNullable<MNXPart['kit']>
      return {
        ...part,
        ...(Object.keys(kit).length > 0 ? { kit } : {}),
        measures: part.measures.map((measure, at) => playing(index, at)?.measures[at] ?? measure),
      }
    }),
  }
}

/** Whether a part holds nothing in a measure but rests and what MNX lets stand in any part. */
function rests({
  sequences,
  clefs,
  staffConfigs,
  stringConfigs,
  ...rest
}: MNXPartMeasure): boolean {
  const silent = (items: MNXPartMeasure['sequences'][number]['content']): boolean =>
    items.every((item) =>
      'content' in item
        ? silent(item.content)
        : item.type === 'space' || !(item.notes ?? item.kitNotes),
    )
  return Object.keys(rest).length === 0 && sequences.every(({ content }) => silent(content))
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

  // The parts each staff of a layout draws in each measure the layout draws.
  const staves: { id: string | undefined; drawn: Set<string>[] }[] = []
  const fromLayout = (content: MNXSystemLayoutContent, layout: string | undefined): void => {
    for (const item of content) {
      if (item.type === 'group') {
        fromLayout(item.content, layout)
        continue
      }
      const drawn = drawnBy.map(
        (id) => new Set(id === layout ? item.sources.map(({ part }) => part) : []),
      )
      staves.push({ id: item.id, drawn })
    }
  }
  for (const { id, content } of document.layouts ?? []) fromLayout(content, id)
  systems.forEach((system, index) => {
    const from = indexes.get(system.measure) ?? NaN
    const next = systems[index + 1]
    const to = next ? (indexes.get(next.measure) ?? NaN) : document.global.measures.length
    for (const { staff, start, end, sources } of system.staffChanges ?? []) {
      const first = indexes.get(start.measure) ?? NaN
      const last = end ? (indexes.get(end.measure) ?? NaN) : to
      const inside = from <= first && first < last && last <= to
      if (!inside || (end !== undefined && last === to)) {
        faults.push(`a staff change of ${staff} is outside its system`)
      }
      const changed = staves.find(({ id }) => id === staff)
      for (let at = first; at < last; at += 1) {
        if (changed) changed.drawn[at] = new Set(sources.map(({ part }) => part))
      }
    }
  })

  for (const [index, performer] of (document.performers ?? []).entries()) {
    const where = `performer ${String(index + 1)}`
    for (const part of performer.parts) players.set(part, (players.get(part) ?? 0) + 1)
    const at = (performer.instrumentChanges ?? []).map(({ location, part }) => {
      if (!performer.parts.includes(part)) faults.push(`${where} changes to a part of another`)
      return indexes.get(location.measure) ?? NaN
    })
    if (at[0] !== 0) faults.push(`${where} does not start with the score`)
    if (at.some((measure, change) => change > 0 && !(measure > (at[change - 1] ?? NaN)))) {
      faults.push(`${where} changes instrument out of order`)
    }
    const played = playedBy(document, performer)
    for (const part of document.parts) {
      if (part.id === undefined || !performer.parts.includes(part.id)) continue
      const { id } = part
      part.measures.forEach((measure, measureIndex) => {
        const place = `part ${id} measure ${String(measureIndex + 1)}`
        const active = played[measureIndex] === id
        if (!active && !rests(measure)) faults.push(`${place} holds music while another plays`)
        const drawn = staves.filter((staff) => staff.drawn[measureIndex]?.has(id)).length
        if (drawn !== (active ? (part.staves ?? 1) : 0)) {
          faults.push(`${place} is drawn on ${String(drawn)} staves`)
        }
      })
    }
  }
  for (const [part, count] of players) {
    if (count > 1) faults.push(`part ${part} is played by ${String(count)} performers`)
  }
  return faults
}
