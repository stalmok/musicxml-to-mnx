// The names a part changes to partway, which a <print> states in a
// <part-name-display> or a <part-abbreviation-display>. The name is drawn from
// the next system on. MNX states the names of a part once, and labels a staff
// in the layout of a system, so a changed name goes into those layouts.

import type { Part, Score } from '../model/score.js'
import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import { displayedName } from './element.js'
import type { ElementReader } from './element.js'
import { systemStarts } from './systems.js'
import type { XmlElement } from '../xml/parse.js'

type Names = Pick<Part, 'name' | 'shortName'>

/** A name a <print> states. An empty one draws nothing. */
interface NameChange {
  readonly kind: keyof Names
  /** The measure of the <print>, counted from zero. */
  readonly measure: number
  readonly value: string
  readonly element: XmlElement
  readonly context: ReportContext
  readonly place: WarningPlace
}

/** The names one part changes to. */
export class NameChanges {
  readonly #changes: NameChange[] = []
  readonly #inForce: Map<keyof Names, string | undefined>

  constructor({ name, shortName }: Names) {
    this.#inForce = new Map([
      ['name', name],
      ['shortName', shortName],
    ])
  }

  /** Takes the names a <print> states. One already in force is no change. */
  read(
    print: ElementReader,
    measure: number,
    warnings: WarningCollector,
    context: ReportContext,
  ): void {
    for (const [kind, tag] of [
      ['name', 'part-name-display'],
      ['shortName', 'part-abbreviation-display'],
    ] as const) {
      // MusicXML allows one of each in a <print>.
      const element = print.child(tag)
      if (!element) continue
      const before = this.#inForce.get(kind) ?? ''
      const value = displayedName(print, element, before) ?? ''
      if (value === before) continue
      this.#inForce.set(kind, value)
      this.#changes.push({ kind, measure, value, element, context, place: warnings.reserve() })
    }
  }

  /**
   * What labels each system that draws one of these names, by the measure the
   * system starts at. `names` are those the part starts with. A change that no
   * system draws is reported.
   */
  labels(
    names: Names,
    systems: readonly number[],
    warnings: WarningCollector,
  ): ReadonlyMap<number, string> {
    const labels = new Map<number, string>()
    const undrawn = new Set(this.#changes)
    const latest = new Map<keyof Names, NameChange>()
    let read = 0
    systems.forEach((start, index) => {
      for (let change; (change = this.#changes[read]) && change.measure <= start; read += 1) {
        latest.set(change.kind, change)
      }
      // The first system draws the full name, and the others the short one.
      const [drawn, other] =
        index === 0 ? (['name', 'shortName'] as const) : (['shortName', 'name'] as const)
      const kind = (latest.get(drawn)?.value ?? names[drawn]) === undefined ? other : drawn
      const change = latest.get(kind)
      if (change === undefined) return
      undrawn.delete(change)
      if (change.value !== names[kind]) labels.set(start, change.value)
    })
    for (const { element, context, place } of undrawn) {
      warnings.addAt(
        place,
        'unrepresentable:element',
        `A <${element.name}> in a <print> names the part from the next system on. No system of ` +
          'the source draws this name, and MNX labels a staff by system, so the name is not ' +
          'converted.',
        context,
        element,
      )
    }
    return labels
  }
}

/**
 * The labels of each system, by the measure the system starts at and then by
 * the part. `changes` runs along the parts of the score.
 */
export function labelsBySystem(
  { globalMeasures, parts }: Score,
  changes: readonly NameChanges[],
  warnings: WarningCollector,
): ReadonlyMap<number, ReadonlyMap<string, string>> {
  const systems = systemStarts(globalMeasures)
  const labels = new Map<number, Map<string, string>>()
  parts.forEach((part, index) => {
    for (const [start, label] of changes[index]?.labels(part, systems, warnings) ?? []) {
      const here = labels.get(start) ?? new Map<string, string>()
      labels.set(start, here.set(part.id, label))
    }
  })
  return labels
}
