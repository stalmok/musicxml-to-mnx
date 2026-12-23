// The staves a source hides with <staff-details print-object="no">. A hidden
// staff stays hidden until another <staff-details> shows it. MNX states the
// staves of a system in its layout, so a staff hidden through a whole system is
// left out of the layout of that system.

import { compareFractions, fraction } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { HiddenStaff, Score } from '../model/score.js'
import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import type { XmlElement } from '../xml/parse.js'

/** Where the source hides or shows a staff. */
interface Statement {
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

  /** Takes what a <staff-details> states about one staff, read at `at` in the measure. */
  take(
    staff: number,
    hidden: boolean,
    at: Fraction,
    element: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    this.#stated.push({ staff, hidden, at, where: { element, context, place: warnings.reserve() } })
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
      if (hidden && !open) {
        ranges.push({ start: opens ? index : index + 1, end: Infinity, partway, where })
      } else if (!hidden && open) {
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
  const starts = [...globalMeasures.keys()].filter((index) => {
    const measure = globalMeasures[index]
    return index === 0 || measure?.systemBreak || measure?.pageBreak
  })
  const systems = starts.map((start, index) => ({
    start,
    end: starts[index + 1] ?? globalMeasures.length,
    hidden: [] as { staff: HiddenStaff; range: HiddenRange }[],
  }))
  const report = (
    { where: { place, context, element } }: HiddenRange,
    code: 'unsupported:element' | 'unrepresentable:hidden-staff',
    message: string,
  ): void => {
    warnings.addAt(place, code, message, context, element)
  }
  const reportKept = (range: HiddenRange): void => {
    report(
      range,
      'unsupported:element',
      'Hiding a staff with <staff-details print-object="no"> is not converted yet where the ' +
        'part changes instrument or the system has no other staff.',
    )
  }

  let drawn = 0
  written.forEach(({ id, staves }, index) => {
    drawn += staves
    const { hidden, split } = parts[index] as (typeof parts)[number]
    for (const { staff, range } of hidden.ranges(staves)) {
      if (split) {
        reportKept(range)
        continue
      }
      let partial = range.partway
      for (const system of systems) {
        if (range.start >= system.end || range.end <= system.start) continue
        if (range.start <= system.start && range.end >= system.end) {
          system.hidden.push({ staff: { part: id, staff }, range })
        } else if (range.start < range.end) partial = true
      }
      if (!partial) continue
      report(
        range,
        'unrepresentable:hidden-staff',
        'This staff is hidden through part of a system, and MNX draws a staff through a ' +
          'whole system or not at all. The staff is drawn there.',
      )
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
  for (const range of kept) reportKept(range)
  return left
}
