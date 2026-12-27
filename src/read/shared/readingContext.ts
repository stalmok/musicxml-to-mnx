// Where the reader is in the score, and where it reports what it finds there.
//
// The part and the measure are stated once, when a context is made. The place
// a warning gives and the path a refusal gives both come from them. A context
// never changes: a part's is made from the score's, and a measure's from its
// part's. The part list makes its own, whose path stops at the list. What
// changes as the reader goes on is in PartState and the measure builder.

import type { DocumentPath } from '../../errors.js'
import type { WarningCode } from '../../warnings.js'
import type { XmlElement } from '../../xml/parse.js'
import type { ReportContext, WarningCollector, WrittenAt } from './collector.js'

export class ReadingContext {
  readonly warnings: WarningCollector
  /** The place as a warning gives it. A mark reported later keeps this. */
  readonly location: ReportContext
  /** The place as a refusal gives it. */
  readonly path: DocumentPath

  constructor(warnings: WarningCollector, location: ReportContext, path: DocumentPath) {
    this.warnings = warnings
    this.location = location
    this.path = path
  }

  /** An element written here, for a report made once it is settled. */
  writtenAt(element: XmlElement): WrittenAt {
    return { context: this.location, element }
  }

  /** Reports a loss about found here. See WarningCollector.add. */
  report(code: WarningCode, message: string, found: XmlElement, attribute?: string): void {
    this.warnings.add(code, message, this.location, found, attribute)
  }

  /** Reports found as not converted at all. See WarningCollector.addWhole. */
  reportWhole(code: WarningCode, message: string, found: XmlElement): void {
    this.warnings.addWhole(code, message, this.location, found)
  }

  /** See WarningCollector.addUndefinedAttribute. */
  reportUndefinedAttribute(found: XmlElement, name: string, consequence: string): void {
    this.warnings.addUndefinedAttribute(found, name, consequence, this.location)
  }

  /** See WarningCollector.addUndefinedText. */
  reportUndefinedText(found: XmlElement, consequence: string, options?: { whole?: boolean }): void {
    this.warnings.addUndefinedText(found, consequence, this.location, options)
  }
}

export class ScoreContext extends ReadingContext {
  constructor(warnings: WarningCollector) {
    super(warnings, {}, ['score-partwise'])
  }
}

export class PartContext extends ReadingContext {
  readonly partId: string

  constructor(score: ScoreContext, partId: string) {
    super(score.warnings, { part: partId }, [...score.path, `part ${partId}`])
    this.partId = partId
  }

  /** The place of a measure of the part, by its index, as a warning gives it. */
  measureAt(measureIndex: number): ReportContext {
    return { part: this.partId, measure: measureIndex + 1 }
  }
}

export class MeasureContext extends ReadingContext {
  /** Which measure of the part this is, counted from zero. */
  readonly measureIndex: number

  /** The label is the number the source gives the measure, where MNX can state it. */
  constructor(part: PartContext, measureIndex: number, label: number | undefined) {
    super(part.warnings, part.measureAt(measureIndex), [
      ...part.path,
      `measure ${String(label ?? measureIndex + 1)}`,
    ])
    this.measureIndex = measureIndex
  }
}
