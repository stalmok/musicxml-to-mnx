// The staves a source does not draw throughout. A <staff-details
// print-object="no"> hides a staff until another one shows it. A <staves> with
// a lower count drops the last staves until another one adds them back. MNX
// states the staves of a system in its layout, so a staff hidden through a
// whole system is left out of the layout of that system.

import { compareFractions, fraction } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { HiddenStaff, Score } from '../model/score.js'
import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import { systemStarts } from './systems.js'
import type { XmlElement } from '../xml/parse.js'

/** What the source hides a staff with. */
type Cause = 'staff-details' | 'staves'

/** Where the source hides or shows a staff. */
interface Statement {
  readonly cause: Cause
  readonly element: XmlElement
  readonly context: ReportContext
  readonly place: WarningPlace
}

/** The measures a staff is hidden through. */
interface HiddenRange {
  /** The first measure, counted from zero. */
  readonly start: number
  /** The measure after the last one, where the staff is shown again. */
  end: number
  /** Whether the range starts or ends partway through a measure. */
  partway: boolean
  readonly where: Statement
}

/** The hidden staves of one part. */
export class HiddenStaves {
  #stated: { staff: number; hidden: boolean; at: Fraction; where: Statement }[] = []
  readonly #ranges = new Map<number, HiddenRange[]>()
  /** What hides each staff now. */
  readonly #causes = new Map<number, Set<Cause>>()

  /** Takes what the source states about one staff, read at `at` in the measure. */
  take(
    staff: number,
    hidden: boolean,
    cause: Cause,
    at: Fraction,
    element: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    this.#stated.push({
      staff,
      hidden,
      at,
      where: { cause, element, context, place: warnings.reserve() },
    })
  }

  /** Settles what a measure states. `end` is the furthest its cursor ran. */
  endMeasure(index: number, end: Fraction): void {
    for (const { staff, hidden, at, where } of this.#stated.splice(0)) {
      const ranges = this.#ranges.get(staff) ?? []
      this.#ranges.set(staff, ranges)
      const last = ranges.at(-1)
      const open = last?.end === Infinity ? last : undefined
      const opens = compareFractions(at, fraction(0)) === 0
      const closes = !opens && compareFractions(at, end) >= 0
      const partway = !opens && !closes
      const causes = this.#causes.get(staff) ?? new Set()
      this.#causes.set(staff, causes)
      if (hidden) causes.add(where.cause)
      else causes.delete(where.cause)
      if (hidden && !open) {
        ranges.push({ start: opens ? index : index + 1, end: Infinity, partway, where })
      } else if (causes.size === 0 && open) {
        open.end = closes ? index + 1 : index
        open.partway ||= partway
      }
    }
  }

  /** The ranges of each staff, for the staves the part has. */
  ranges(staves: number): { staff: number; range: HiddenRange }[] {
    return [...this.#ranges]
      .filter(([staff]) => staff <= staves)
      .flatMap(([staff, ranges]) => ranges.map((range) => ({ staff, range })))
  }
}

const CODES = {
  kept: 'unsupported:element',
  partial: 'unrepresentable:hidden-staff',
} as const

const WHOLE_SYSTEMS =
  'through part of a system, and MNX draws a staff through a whole system or not at all. The ' +
  'staff is drawn there.'
const NOT_YET =
  'is not converted yet where the part changes instrument or the system has no other staff.'

/** What is reported of a staff that is hidden and still drawn. */
const MESSAGES: Record<keyof typeof CODES, Record<Cause, string>> = {
  kept: {
    'staff-details': `Hiding a staff with <staff-details print-object="no"> ${NOT_YET}`,
    staves: `Leaving out a staff the part drops ${NOT_YET} The staff is drawn empty.`,
  },
  partial: {
    'staff-details': `This staff is hidden ${WHOLE_SYSTEMS}`,
    staves: `The part drops a staff ${WHOLE_SYSTEMS}`,
  },
}

/**
 * The staves hidden through each system, keyed by the measure the system
 * starts at, and a report for each staff that is hidden and still drawn. `parts`
 * runs along the parts of the score. A part that is split between instruments
 * keeps its staves, because staff changes draw on them.
 */
export function hiddenBySystem(
  { globalMeasures, parts: written }: Score,
  parts: readonly { hidden: HiddenStaves; split: boolean }[],
  warnings: WarningCollector,
): ReadonlyMap<number, readonly HiddenStaff[]> {
  const starts = systemStarts(globalMeasures)
  const systems = starts.map((start, index) => ({
    start,
    end: starts[index + 1] ?? globalMeasures.length,
    hidden: [] as { staff: HiddenStaff; range: HiddenRange }[],
  }))
  // One <staves> can drop several staves, and is reported once.
  const reported = { kept: new Set<XmlElement>(), partial: new Set<XmlElement>() }
  const report = (
    { where: { cause, place, context, element } }: HiddenRange,
    kind: keyof typeof MESSAGES,
  ): void => {
    if (reported[kind].has(element)) return
    reported[kind].add(element)
    warnings.addAt(place, CODES[kind], MESSAGES[kind][cause], context, element)
  }

  let drawn = 0
  written.forEach(({ id, staves }, index) => {
    drawn += staves
    const { hidden, split } = parts[index] as (typeof parts)[number]
    for (const { staff, range } of hidden.ranges(staves)) {
      if (split) {
        report(range, 'kept')
        continue
      }
      let partial = range.partway
      for (const system of systems) {
        if (range.start >= system.end || range.end <= system.start) continue
        if (range.start <= system.start && range.end >= system.end) {
          system.hidden.push({ staff: { part: id, staff }, range })
        } else if (range.start < range.end) partial = true
      }
      if (partial) report(range, 'partial')
    }
  })

  const kept = new Set<HiddenRange>()
  const left = new Map<number, readonly HiddenStaff[]>()
  for (const { start, hidden } of systems) {
    if (hidden.length === drawn) for (const { range } of hidden) kept.add(range)
    else if (hidden.length > 0)
      left.set(
        start,
        hidden.map(({ staff }) => staff),
      )
  }
  for (const range of kept) report(range, 'kept')
  return left
}
