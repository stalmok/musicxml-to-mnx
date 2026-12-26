// Collects the loss report while the reader walks the source.
//
// A warning about an element takes its name and its line from the element
// itself, so the two cannot disagree. The context says only which part and
// measure the warning is in.
//
// The report is in source order: warnings are sorted by the offset of their
// element in the source file. A warning with no element of its own takes the
// offset of the most specific element known:
//
// - A <divisions> the source leaves out: the element that needs it.
// - A key or time signature in force on a measure: the <measure> of its part.
//
// Warnings at one offset keep the order they were added in. So the reader can
// report a loss at any time, such as once every part is read.

import type { ConversionWarning, WarningCode, WarningContext } from '../warnings.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute as readAttribute, readWholeElement, trimmedText } from '../xml/tree.js'

/** Where a warning is, apart from its line, which comes from an element. */
export type ReportContext = Omit<WarningContext, 'line'> & { readonly line?: never }

/**
 * A place kept in the report, taken where an element is read and reported
 * through once the decision about it can be made. See reserve.
 */
export type WarningPlace = number

/** A place kept for a warning about an element, moved by settleHeld. */
export interface HeldPlace {
  place: WarningPlace
}

export class WarningCollector {
  readonly #warnings: { offset: number; warning: ConversionWarning }[] = []
  readonly #held: { held: HeldPlace; line: number }[] = []
  #next = 0

  /**
   * Reports a loss about found, which gives the warning its element and its
   * line. A named attribute is the part of found the loss is about, and
   * counts as read, so the sweep does not report it a second time.
   */
  add(
    code: WarningCode,
    message: string,
    context: ReportContext,
    found: XmlElement,
    attribute?: string,
  ): void {
    this.addAt(this.reserve(), code, message, context, found, attribute)
  }

  /**
   * Reports found as not converted at all. Every attribute on it and every
   * element below it counts as read, so the sweep does not report them a
   * second time.
   */
  addWhole(code: WarningCode, message: string, context: ReportContext, found: XmlElement): void {
    readWholeElement(found)
    this.add(code, message, context, found)
  }

  /**
   * Reports an attribute of found whose value MusicXML does not define, or a
   * required one the source leaves out. The consequence finishes the
   * sentence, as in "and is not carried over."
   */
  addUndefinedAttribute(
    found: XmlElement,
    name: string,
    consequence: string,
    context: ReportContext,
  ): void {
    const written = readAttribute(found, name)
    const article = articleFor(found)
    if (written === undefined) {
      this.add(
        'missing:attribute',
        `${article} <${found.name}> states no ${name}, ${consequence}`,
        context,
        found,
      )
      return
    }
    this.add(
      'unresolved:attribute-value',
      `${article} <${found.name}> of ${name} "${written}" is not one MusicXML defines, ${consequence}`,
      context,
      found,
      name,
    )
  }

  /**
   * Reports found, whose text is not a value MusicXML defines for it. The
   * consequence finishes the sentence, as in "and is not carried over." A
   * whole report also accounts for every attribute on found, as addWhole does.
   */
  addUndefinedText(
    found: XmlElement,
    consequence: string,
    context: ReportContext,
    { whole = false } = {},
  ): void {
    const message =
      `${articleFor(found)} <${found.name}> of "${trimmedText(found)}" is not one MusicXML ` +
      `defines, ${consequence}`
    if (whole) this.addWhole('unresolved:element-value', message, context, found)
    else this.add('unresolved:element-value', message, context, found)
  }

  /**
   * Reports a <divisions> the source leaves out. at is where it is needed,
   * and gives the warning its line.
   */
  addMissing(
    code: 'missing:divisions',
    message: string,
    context: ReportContext,
    at: XmlElement,
  ): void {
    this.#push(at.offset, {
      code,
      message,
      element: 'divisions',
      attribute: undefined,
      context: { ...context, line: at.line },
    })
  }

  /**
   * Reports parts that disagree about the key or time signature in force on a
   * measure. A part may carry it over from an earlier measure, so no element
   * in this measure need state it. The warning names the kind of element and
   * gives no line. measure is the <measure> of the part.
   */
  addForMeasure(
    code: WarningCode,
    message: string,
    context: ReportContext,
    measure: XmlElement,
    element: 'key' | 'time',
    attribute?: string,
  ): void {
    this.#push(measure.offset, { code, message, element, attribute, context })
  }

  /**
   * Gives a place for addAt. The report is sorted by offset, so a place no
   * longer has an effect on it.
   */
  reserve(): WarningPlace {
    return this.#next++
  }

  /**
   * Keeps a place for a warning about found that is decided later. The place
   * moves when settleHeld is next called, so found's warning comes after the
   * ones the element holding it reports as it is read.
   */
  hold(found: XmlElement): HeldPlace {
    const held = { place: this.reserve() }
    this.#held.push({ held, line: found.line })
    return held
  }

  /**
   * Moves the places held since the last call past every place taken so far,
   * in the order of the lines their elements are written on. Called once an
   * element of a measure has been read and swept for what it does not convert.
   */
  settleHeld(): void {
    const byLine = [...this.#held].sort((a, b) => a.line - b.line)
    for (const { held } of byLine) held.place = this.reserve()
    this.#held.length = 0
  }

  /** The same as add. The place has no effect. */
  addAt(
    _place: WarningPlace,
    code: WarningCode,
    message: string,
    context: ReportContext,
    found: XmlElement,
    attribute?: string,
  ): void {
    if (attribute !== undefined) readAttribute(found, attribute)
    const at = { ...context, line: found.line }
    this.#push(found.offset, { code, message, element: found.name, attribute, context: at })
  }

  #push(offset: number, warning: ConversionWarning): void {
    this.#warnings.push({ offset, warning })
  }

  /** A copy of the report, in source order. */
  list(): readonly ConversionWarning[] {
    return [...this.#warnings].sort((a, b) => a.offset - b.offset).map((entry) => entry.warning)
  }
}

export function articleFor(found: XmlElement): 'A' | 'An' {
  return /^[aeiou]/.test(found.name) ? 'An' : 'A'
}

/**
 * The element something is written with, and the part and measure it sits in.
 * Something reported after its element is read carries both.
 */
export interface WrittenAt {
  context: ReportContext
  element: XmlElement
  /**
   * The element's place in the report: after the warnings of the note or
   * direction it is written in, and before those of the next.
   */
  place: HeldPlace
}

/** Where an element is written, holding its place in the report from now. */
export function writtenAt(
  element: XmlElement,
  context: ReportContext,
  warnings: WarningCollector,
): WrittenAt {
  return { context, element, place: warnings.hold(element) }
}

/** Reports a loss at the place its element took in the document. */
export function reportAt(
  where: WrittenAt,
  code: WarningCode,
  message: string,
  warnings: WarningCollector,
  attribute?: string,
): void {
  warnings.addAt(where.place.place, code, message, where.context, where.element, attribute)
}
