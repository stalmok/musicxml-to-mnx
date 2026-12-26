// Writes the score rendering, with its pages, systems and staff changes, and
// the performers whose parts the staff changes draw.

import { fraction, isZero } from '../fraction.js'
import type { InstrumentChange, Part, Score, SpanStop } from '../model/score.js'
import type {
  MNXDocument,
  MNXStaffChange,
  MNXInstrumentChange,
  MNXPage,
  MNXSystem,
} from '../types/mnx.js'
import { startsSystem, writesPages } from './layouts.js'
import type { Layouts } from './layouts.js'
import { writeMeasurePosition } from './positions.js'
import type { MeasureNames } from './positions.js'

export function writePerformers(
  score: Score,
  names: MeasureNames,
): Pick<MNXDocument, 'performers'> {
  if (score.performers === undefined) return {}
  const change = ({ part, at }: InstrumentChange): MNXInstrumentChange => ({
    part,
    location: writeMeasurePosition(names, at),
  })
  return {
    performers: score.performers.map(({ name, shortName, parts, instrumentChanges }) => {
      const [first, second, ...rest] = instrumentChanges
      return {
        ...(name !== undefined ? { name } : {}),
        ...(shortName !== undefined ? { shortName } : {}),
        parts: [...parts],
        instrumentChanges: [change(first), change(second), ...rest.map(change)],
      }
    }),
  }
}

/**
 * The staff changes of each system, by the measures the systems start at:
 * each stretch in which a performer plays another part than the first. A
 * staff change ends with its system, so a stretch that runs on is stated
 * again in the next one.
 */
function writeStaffChanges(
  score: Score,
  layouts: Layouts | undefined,
  names: MeasureNames,
  systems: readonly number[],
): MNXStaffChange[][] {
  const written = systems.map((): MNXStaffChange[] => [])
  const last = score.globalMeasures.length
  for (const {
    parts: [first],
    instrumentChanges,
  } of score.performers ?? []) {
    let system = 0
    instrumentChanges.forEach(({ part, at }, index) => {
      while ((systems[system + 1] ?? last) <= at.measure) system += 1
      if (part === first) return
      const end: SpanStop = instrumentChanges[index + 1]?.at ?? {
        measure: last,
        position: fraction(0),
      }
      const runsInto = (start: number) =>
        start < end.measure ||
        (start === end.measure && (!isZero(end.position) || end.graceIndex !== undefined))
      for (let on = system; runsInto(systems[on] ?? last); on += 1) {
        const opens = systems[on] ?? at.measure
        const start = opens > at.measure ? { measure: opens, position: fraction(0) } : at
        const runsOn = end.measure >= (systems[on + 1] ?? last)
        const staves = layouts?.staffIds(systems[on]).get(first) ?? []
        staves.forEach((staff, place) => {
          written[on]?.push({
            staff,
            start: writeMeasurePosition(names, start),
            ...(runsOn ? {} : { end: writeMeasurePosition(names, end) }),
            sources: [{ part, ...(staves.length > 1 ? { staff: place + 1 } : {}) }],
          })
        })
      }
    })
  }
  return written
}

/** Whether the part is written at another pitch than it sounds. */
export const movesPitches = ({ transposition }: Part): boolean =>
  transposition !== undefined &&
  (transposition.staffDistance !== 0 || transposition.halfSteps !== 0)

/**
 * The scores object: one score, written when the source draws a
 * multi-measure rest or states a system or page break, or when the document
 * has a layout, or draws a part at another pitch than it sounds. A staff
 * change stands in a system, so a performer writes the page structure too.
 * Those are the only things this converter states on it.
 *
 * A score is the only thing that can name a layout, so a document with a
 * layout needs one even with nothing else to say.
 */
export function writeScores(
  score: Score,
  names: MeasureNames,
  layouts: Layouts | undefined,
  name: string,
): Pick<MNXDocument, 'scores'> {
  const rests = score.globalMeasures.flatMap((measure, index) => {
    if (measure.multimeasureRest === undefined) return []
    return [{ start: names.of(index), duration: measure.multimeasureRest }]
  })

  // Any break writes the whole page structure: the first system of the score
  // is implicit in MusicXML and stated in MNX, so it opens the first page. A
  // page break starts a system of its own, stated or not.
  const pages: MNXPage[] = []
  if (writesPages(score)) {
    const starts = [...score.globalMeasures.keys()].filter(
      (index) => index === 0 || startsSystem(score.globalMeasures[index]),
    )
    const staffChanges = writeStaffChanges(score, layouts, names, starts)
    let systems: MNXSystem[] = []
    starts.forEach((start, index) => {
      if (score.globalMeasures[start]?.pageBreak && systems.length > 0) {
        pages.push({ systems })
        systems = []
      }
      const changes = staffChanges[index] ?? []
      const layout = layouts?.bySystem.get(start)
      systems.push({
        measure: names.of(start),
        ...(layout !== undefined ? { layout } : {}),
        ...(changes.length > 0 ? { staffChanges: changes } : {}),
      })
    })
    pages.push({ systems })
  }

  const useWritten = score.concertPitch !== true && score.parts.some(movesPitches)

  if (rests.length === 0 && pages.length === 0 && layouts === undefined && !useWritten) return {}

  // MNX requires a score name. A work's title names the work, not a score of
  // it, so the caller's name is used, else a placeholder.
  return {
    scores: [
      {
        name,
        ...(layouts !== undefined ? { layout: layouts.score } : {}),
        ...(rests.length > 0 ? { multimeasureRests: rests } : {}),
        ...(pages.length > 0 ? { pages } : {}),
        // MNX reads a score without it as drawn at concert pitch.
        ...(useWritten ? { useWritten } : {}),
      },
    ],
  }
}
