// Reading a <barline>: the line drawn at the edge of a measure, the repeat
// signs on it, and the bracket over a first or second time ending.
//
// MusicXML hangs all of these off one element, placed at the left or right
// edge of the measure it belongs to. MNX states them on the score's measure
// rather than the part's, because a barline is the whole score's: every part
// is cut at the same place.
//
// MusicXML marks where an ending starts and where it stops, several measures
// apart. MNX states it once, on the measure where it starts, as how many
// measures it runs for. Endings joins the two, one part at a time.

import type { Fraction } from '../fraction.js'
import type { BarlineType, Coda, Fermata, RepeatEnd, Segno } from '../model/score.js'
import type { ReportContext, WarningCollector, WarningPlace } from './collector.js'
import { restatesColor, sameNumbers, sameRepeatEnd } from './globalMeasures.js'
import type { ReadGlobalMeasure } from './globalMeasures.js'
import type { PartCollector, PartMeasure } from './partCollector.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, peekAttribute, text, trimmedText } from '../xml/tree.js'
import { readColor } from './color.js'
import { stated } from './element.js'
import type { ElementReader, Stated } from './element.js'
import { entriesOf } from './tables.js'
import { reportHidden } from './unrepresentable.js'
import { readFermataAt } from './marks.js'
import { parseWholeNumber } from './numbers.js'

// MusicXML's bar styles, in MNX's spelling. MusicXML names the two strokes
// and MNX names the result.
const MUSICXML_SPELLINGS: Record<BarlineType, string> = {
  regular: 'regular',
  dotted: 'dotted',
  dashed: 'dashed',
  heavy: 'heavy',
  double: 'light-light',
  final: 'light-heavy',
  heavyLight: 'heavy-light',
  heavyHeavy: 'heavy-heavy',
  tick: 'tick',
  short: 'short',
  noBarline: 'none',
}

// The same table the way it is read: MusicXML's word to the model's line.
const BAR_STYLES = new Map<string, BarlineType>(
  entriesOf(MUSICXML_SPELLINGS).map(([line, spelling]) => [spelling, line]),
)

/**
 * An ending beginning here, with the numbers written over it. A bracket is
 * reported once the part is whole, so its <ending> comes along with it.
 */
export interface EndingStart {
  numbers: readonly number[]
  color: string | undefined
  /** Whether it belongs to the measure across the edge it is written on. */
  acrossEdge: boolean
  element: XmlElement
}

/** An ending finishing here, and whether it is drawn with a closing hook. */
export interface EndingStop {
  open: boolean
  color: string | undefined
  /** Whether it belongs to the measure across the edge it is written on. */
  acrossEdge: boolean
  element: XmlElement
}

/**
 * A repeat sign facing away from the measure it is written in: a start for
 * the next measure, or the end of the measure before.
 */
export type RepeatAcrossEdge =
  | { readonly kind: 'startsNext' }
  | { readonly kind: 'endsPrevious'; readonly repeatEnd: Stated<RepeatEnd> }

/** Whether the part has a measure before and after the one being read. */
export interface Neighbors {
  readonly previous: boolean
  readonly next: boolean
}

/** What one <barline> was found to carry. */
export interface BarlineReading {
  barline: Stated<BarlineType> | undefined
  repeatStart: boolean
  repeatEnd: Stated<RepeatEnd> | undefined
  /** A repeat sign that belongs to the measure across this edge. */
  acrossEdge: RepeatAcrossEdge | undefined
  endingStart: EndingStart | undefined
  endingStop: EndingStop | undefined
  fermata: Stated<Fermata> | undefined
  /** A segno drawn on the barline, the same sign a direction can carry. */
  segno: Stated<Segno> | undefined
  /** A coda drawn on the barline, the same sign a direction can carry. */
  coda: Stated<Coda> | undefined
}

const NOTHING: BarlineReading = {
  barline: undefined,
  repeatStart: false,
  repeatEnd: undefined,
  acrossEdge: undefined,
  endingStart: undefined,
  endingStop: undefined,
  fermata: undefined,
  segno: undefined,
  coda: undefined,
}

export function readBarline(
  element: ElementReader,
  position: Fraction,
  neighbors: Neighbors,
  warnings: WarningCollector,
  context: ReportContext,
): BarlineReading {
  // Where on the measure it sits. MusicXML's default is the right edge, and
  // it also allows one partway through, which is neither edge.
  const location = attribute(element.element, 'location') ?? 'right'
  const atStart = location === 'left'

  if (location !== 'left' && location !== 'right') {
    warnings.add(
      'unrepresentable:barline',
      `A <barline> at "${location}" is drawn partway through the measure, and MNX ` +
        'states the barline that closes one.',
      context,
      element.element,
    )
    // The one warning accounts for the barline's own marks and attributes, so
    // they are not reported a second time. A trill line, footnote or level
    // written on it is notation of its own and is still reported.
    element.skip('bar-style', 'repeat', 'ending', 'fermata', 'segno', 'coda')
    for (const name of Object.keys(element.element.attributes)) attribute(element.element, name)
    return NOTHING
  }

  // The repeat is read first, because a bar style at the opening edge is
  // usually how a repeat start is drawn.
  const repeat = readRepeat(element, atStart, neighbors, warnings, context)
  const fermatas = element.children('fermata')
  const fermata = fermatas[0]

  return {
    ...NOTHING,
    ...repeat,
    barline: stated(readBarStyle(element, atStart, repeat, warnings, context), element.element),
    ...readEnding(element, atStart, neighbors, warnings, context),
    fermata: atStart
      ? reportOpeningFermata(element, warnings, context)
      : fermata && stated(readFermataAt(fermatas, warnings, context), fermata),
    segno: readSegno(element, position, warnings, context),
    coda: readCoda(element, position, warnings, context),
  }
}

/**
 * A segno drawn on the barline rather than between the notes as a direction.
 * It is the same sign, at the measure edge the barline sits on, so it takes
 * the cursor's position there: the start of the measure at the opening edge,
 * the end at the closing one. MusicXML allows at most one <segno> per
 * <barline>, so child() is correct. MNX's segno has no label, so the segno
 * attribute on <barline>, which names the sign for playback, is reported.
 */
function readSegno(
  element: ElementReader,
  position: Fraction,
  warnings: WarningCollector,
  context: ReportContext,
): Stated<Segno> | undefined {
  const segno = element.child('segno')
  if (!segno) return undefined

  return {
    value: {
      location: position,
      glyph: attribute(segno, 'smufl'),
      color: readColor(segno, warnings, context),
    },
    element: segno,
  }
}

/**
 * A coda drawn on the barline, read the same way as a segno there. MusicXML
 * allows at most one <coda> per <barline>, so child() is correct. MNX's coda
 * has no label, so the coda attribute on <barline> is reported.
 */
function readCoda(
  element: ElementReader,
  position: Fraction,
  warnings: WarningCollector,
  context: ReportContext,
): Stated<Coda> | undefined {
  const coda = element.child('coda')
  if (!coda) return undefined
  return {
    value: {
      location: position,
      glyph: attribute(coda, 'smufl'),
      color: readColor(coda, warnings, context),
    },
    element: coda,
  }
}

/**
 * A fermata written at the opening edge of a measure is held over the barline
 * that closes the measure before, which is where MNX would state it. Moving it
 * there is a guess about which measure the source meant, so it is reported.
 */
function reportOpeningFermata(
  element: ElementReader,
  warnings: WarningCollector,
  context: ReportContext,
): undefined {
  for (const found of element.children('fermata')) {
    warnings.addWhole(
      'unrepresentable:barline',
      'A fermata is written at the start of a measure, and MNX states one over the ' +
        'barline that closes a measure.',
      context,
      found,
    )
  }
  return undefined
}

type RepeatReading = Pick<BarlineReading, 'repeatStart' | 'repeatEnd' | 'acrossEdge'>

const NO_REPEAT: RepeatReading = {
  repeatStart: false,
  repeatEnd: undefined,
  acrossEdge: undefined,
}

function readBarStyle(
  element: ElementReader,
  atStart: boolean,
  { repeatStart, acrossEdge }: RepeatReading,
  warnings: WarningCollector,
  context: ReportContext,
): BarlineType | undefined {
  const style = element.child('bar-style')
  if (!style) return undefined

  const written = trimmedText(style)
  const type = BAR_STYLES.get(written)
  if (!type) {
    warnings.addUndefinedText(style, 'and is not carried over.', context)
    return undefined
  }

  // MNX states one barline per measure, which is the one closing it. A line
  // drawn at the opening edge has no home, and is not the same thing as
  // the previous measure's closing line.
  //
  // A heavy-light there is how a repeat start is drawn, and MNX's repeatStart
  // already draws one, so nothing is lost. The same holds for a light-heavy
  // and a repeat end. Any other style beside the repeat is reported below.
  if (atStart && repeatStart && type === 'heavyLight') return undefined
  if (atStart && acrossEdge && type === 'final') return undefined
  if (!atStart && acrossEdge && type === 'heavyLight') return undefined

  if (atStart) {
    warnings.add(
      'unrepresentable:barline',
      `A <bar-style> of "${written}" is drawn at the start of the measure, and MNX ` +
        'states the barline that closes one.',
      context,
      style,
    )
    return undefined
  }
  return type
}

/**
 * MNX states a repeat start on the measure it opens and a repeat end on the
 * measure it closes. A sign facing away from the edge it is written on sits
 * on the neighbouring measure's edge, and belongs to that measure.
 */
function readRepeat(
  element: ElementReader,
  atStart: boolean,
  neighbors: Neighbors,
  warnings: WarningCollector,
  context: ReportContext,
): RepeatReading {
  const repeat = element.child('repeat')
  if (!repeat) return NO_REPEAT

  if (peekAttribute(repeat, 'winged') === 'none') attribute(repeat, 'winged')

  const direction = attribute(repeat, 'direction')
  if (direction === 'forward' && !atStart && !neighbors.next) {
    warnings.addWhole(
      'unrepresentable:barline',
      'A forward repeat is written at the end of the last measure. MNX states a repeat ' +
        'start on the measure it opens, and no measure follows.',
      context,
      repeat,
    )
    return NO_REPEAT
  }
  if (direction === 'backward' && atStart && !neighbors.previous) {
    warnings.addWhole(
      'unrepresentable:barline',
      'A backward repeat is written at the start of the first measure. MNX states a repeat ' +
        'end on the measure it closes, and no measure comes before.',
      context,
      repeat,
    )
    return NO_REPEAT
  }

  if (direction === 'forward') {
    return atStart
      ? { ...NO_REPEAT, repeatStart: true }
      : { ...NO_REPEAT, acrossEdge: { kind: 'startsNext' } }
  }

  if (direction === 'backward') {
    const repeatEnd = { value: { times: readTimes(repeat, warnings, context) }, element: repeat }
    return atStart
      ? { ...NO_REPEAT, acrossEdge: { kind: 'endsPrevious', repeatEnd } }
      : { ...NO_REPEAT, repeatEnd }
  }

  warnings.addUndefinedAttribute(repeat, 'direction', 'and is not carried over.', context)
  return NO_REPEAT
}

/**
 * The repeat signs of a part that belong to the measure across the edge they
 * are written on, moved there once the part is read.
 */
export class RepeatsAcrossEdges implements PartCollector {
  readonly #partId: string
  // Keyed by the index of the measure after the edge.
  readonly #byEdge = new Map<number, RepeatAcrossEdge[]>()

  constructor(partId: string) {
    this.#partId = partId
  }

  add(at: number, repeat: RepeatAcrossEdge | undefined): void {
    if (!repeat) return
    const edge = repeat.kind === 'startsNext' ? at + 1 : at
    this.#byEdge.set(edge, [...(this.#byEdge.get(edge) ?? []), repeat])
  }

  finish(measures: readonly PartMeasure[], warnings: WarningCollector): void {
    let before: ReadGlobalMeasure | undefined
    measures.forEach(({ global: after }, at) => {
      if (before) {
        for (const repeat of this.#byEdge.get(at) ?? []) {
          this.#move(repeat, before, after, at, warnings)
        }
      }
      before = after
    })
  }

  #move(
    repeat: RepeatAcrossEdge,
    before: ReadGlobalMeasure,
    after: ReadGlobalMeasure,
    at: number,
    warnings: WarningCollector,
  ): void {
    if (repeat.kind === 'startsNext') {
      after.repeatStart = true
      // A heavy-light is how the sign is drawn, and repeatStart draws it.
      if (before.barline?.value === 'heavyLight') before.barline = undefined
      return
    }
    // A light-heavy is how the sign is drawn, and repeatEnd draws it.
    if (before.barline?.value === 'final') before.barline = undefined
    if (before.repeatEnd && !sameRepeatEnd(before.repeatEnd.value, repeat.repeatEnd.value)) {
      warnings.add(
        'inconsistent:barline',
        'A barline states a different repeat from the one that closes the measure before. ' +
          'The first is the one converted.',
        { part: this.#partId, measure: at + 1 },
        repeat.repeatEnd.element,
      )
    }
    before.repeatEnd ??= repeat.repeatEnd
  }
}

/** The fewest times MNX plays a repeated passage. */
export const FEWEST_REPEAT_TIMES = 2

/** A whole number from 0, as MusicXML writes a count, whatever its size. */
const UNSIGNED_DIGITS = /^\+?\d+$/

/**
 * How many times the passage is played, where the source counts them.
 * MusicXML allows any whole number from 0. MNX plays a repeat at least twice,
 * so a lower count is reported and not carried over.
 */
function readTimes(
  repeat: XmlElement,
  warnings: WarningCollector,
  context: ReportContext,
): number | undefined {
  const written = attribute(repeat, 'times')
  if (written === undefined) return undefined

  // MusicXML reads the count with the spaces around it collapsed.
  const stated = written.trim()
  const times = parseWholeNumber(stated)
  if (times === undefined && UNSIGNED_DIGITS.test(stated)) {
    warnings.add(
      'unsupported:element',
      `A <repeat> is played "${written}" times, a count too large to read exactly, ` +
        'and the count is not carried over.',
      context,
      repeat,
    )
    return undefined
  }
  if (times === undefined || times < 0) {
    warnings.add(
      'unresolved:attribute-value',
      `A <repeat> is played "${written}" times, which is not a count from 0, ` +
        'and the count is not carried over.',
      context,
      repeat,
      'times',
    )
    return undefined
  }
  if (times < FEWEST_REPEAT_TIMES) {
    warnings.add(
      'unrepresentable:repeat-times',
      `A <repeat> states a count of ${String(times)}, and MNX plays a repeat at least ` +
        `${String(FEWEST_REPEAT_TIMES)} times, so the count is not carried over.`,
      context,
      repeat,
      'times',
    )
    return undefined
  }
  return times
}

function readEnding(
  element: ElementReader,
  atStart: boolean,
  neighbors: Neighbors,
  warnings: WarningCollector,
  context: ReportContext,
): {
  endingStart: EndingStart | undefined
  endingStop: EndingStop | undefined
} {
  const ending = element.child('ending')
  if (!ending) return { endingStart: undefined, endingStop: undefined }

  reportHidden(ending, warnings, context)

  // Which times the bracket covers, and the text it prints. Only the start's
  // reach MNX. A stop's numbers are compared with the start's once the part is
  // read, and an unknown type is not carried over, so both are accounted for
  // here once for every branch.
  attribute(ending, 'number')
  text(ending)
  const color = readColor(ending, warnings, context)?.toLowerCase()

  const type = attribute(ending, 'type')
  if (type === 'start') {
    const numbers = endingNumbers(ending, warnings, context)
    reportEndingText(ending, numbers, warnings, context)
    return {
      endingStart: {
        numbers,
        color,
        acrossEdge: !atStart && neighbors.next,
        element: ending,
      },
      endingStop: undefined,
    }
  }
  // "stop" closes the bracket with a hook; "discontinue" leaves it open,
  // which is how a final ending that runs to the end of the piece is drawn.
  if (type === 'stop' || type === 'discontinue') {
    return {
      endingStart: undefined,
      endingStop: {
        open: type === 'discontinue',
        color,
        acrossEdge: atStart && neighbors.previous,
        element: ending,
      },
    }
  }

  warnings.addUndefinedAttribute(ending, 'type', 'and is not carried over.', context)
  return { endingStart: undefined, endingStop: undefined }
}

/**
 * The times an ending covers, which MusicXML writes as a comma-separated list
 * on the element and MNX states as a list of integers.
 */
function endingNumbers(
  ending: XmlElement,
  warnings: WarningCollector,
  context: ReportContext,
): readonly number[] {
  const written = attribute(ending, 'number') ?? ''
  const numbers: number[] = []

  for (const part of written.split(',')) {
    const trimmed = part.trim()
    if (trimmed === '') continue
    // Both formats count the times from 1, so a zero states no time. Such a
    // list is reported, not guessed at.
    if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1) {
      warnings.add(
        'unresolved:attribute-value',
        `An <ending> is numbered "${written}", which is not a list of times counted from 1.`,
        context,
        ending,
        'number',
      )
      return []
    }
    if (!Number.isSafeInteger(Number(trimmed))) {
      warnings.add(
        'unsupported:element',
        `An <ending> is numbered "${written}", a time too large to read exactly.`,
        context,
        ending,
      )
      return []
    }
    numbers.push(Number(trimmed))
  }
  return numbers
}

/**
 * MusicXML writes text in an <ending> only where what is printed over the
 * bracket differs from its numbers. MNX's ending states the numbers and has no
 * text, so text that prints other numbers, or anything besides them, is
 * reported. Text that only spells the numbers, such as "1., 2." or "1.-3.",
 * prints what MNX draws from them.
 */
function reportEndingText(
  ending: XmlElement,
  numbers: readonly number[],
  warnings: WarningCollector,
  context: ReportContext,
): void {
  const text = trimmedText(ending)
  if (text === '') return
  // A number attribute that is not a list of times is reported already.
  if (numbers.length === 0 && attribute(ending, 'number')?.trim()) return

  const printed = printedNumbers(text, numbers.length)
  if (printed && printed.join() === numbers.join()) return

  warnings.add(
    'unrepresentable:ending-text',
    `An ending is printed as "${text}", and MNX prints an ending's numbers only.`,
    context,
    ending,
  )
}

/**
 * The numbers a text spells out, where it holds nothing else: numbers, each
 * with an optional period, and a range written with a dash, separated by
 * commas, spaces or the periods alone. Nothing where it holds any other
 * character, a dash outside a range, a range counting down, or more than most
 * numbers.
 */
function printedNumbers(text: string, most: number): number[] | undefined {
  if (!/^[\d.,\s\-–]+$/.test(text)) return undefined

  const parts = text.match(/\d+\.?\s*[-–]\s*\d+|\d+/g)
  if (!parts) return undefined
  const ranges = parts.filter((part) => /[-–]/.test(part))
  if (ranges.length !== (text.match(/[-–]/g) ?? []).length) return undefined

  const numbers: number[] = []
  for (const part of parts) {
    const [first = 0, last = first] = part.split(/[-–]/).map((side) => parseInt(side, 10))
    if (last < first) return undefined
    for (let number = first; number <= last; number++) {
      if (numbers.length === most) return undefined
      numbers.push(number)
    }
  }
  return numbers
}

/** Whether a second start says nothing against the first. One with no color does not. */
export function restatesStart(first: EndingStart, second: EndingStart): boolean {
  return sameNumbers(first.numbers, second.numbers) && restatesColor(first, second)
}

/** The same, for a stop, but for its number. */
export function restatesStop(first: EndingStop, second: EndingStop): boolean {
  return first.open === second.open && restatesColor(first, second)
}

/**
 * Whether a later <ending> gives the numbers of an earlier one. MusicXML
 * writes an empty number where the times are not known, so that says nothing
 * against the earlier one. A list that cannot be read is compared as written.
 */
function restatesNumbers(first: XmlElement, second: XmlElement): boolean {
  const times = writtenTimes(second)
  return times === '' || times === writtenTimes(first)
}

/** The times an <ending> is numbered with, without spaces or leading zeros. */
function writtenTimes(ending: XmlElement): string {
  return (peekAttribute(ending, 'number') ?? '')
    .split(',')
    .map((time) => time.trim().replace(/^0+(?=\d)/, ''))
    .filter((time) => time !== '')
    .join()
}

/** An ending's start or stop, the measure that writes it, and the place its warning takes. */
type Placed<T> = T & { readonly writtenIn: number; readonly place: WarningPlace }

function addTo<T>(map: Map<number, T[]>, at: number, found: T): void {
  map.set(at, [...(map.get(at) ?? []), found])
}

/**
 * The ends of every ending in a part, joined once the part is read. MNX
 * states an ending on the measure where it begins, as the number of measures
 * it covers, so how far it runs is only known once its stop has been met.
 *
 * Endings do not nest, so one bracket is open at a time and a stop closes it
 * whatever it is numbered. A stop numbered otherwise than its start is reported.
 */
export class Endings implements PartCollector {
  readonly #partId: string
  // The starts and the stops, keyed by the index of the measure each belongs to.
  readonly #starts = new Map<number, Placed<EndingStart>[]>()
  readonly #stops = new Map<number, Placed<EndingStop>[]>()

  constructor(partId: string) {
    this.#partId = partId
  }

  add(
    at: number,
    start: EndingStart | undefined,
    stop: EndingStop | undefined,
    warnings: WarningCollector,
  ): void {
    const written = { writtenIn: at, place: warnings.reserve() }
    if (start) addTo(this.#starts, start.acrossEdge ? at + 1 : at, { ...start, ...written })
    if (stop) addTo(this.#stops, stop.acrossEdge ? at - 1 : at, { ...stop, ...written })
  }

  finish(measures: readonly PartMeasure[], warnings: WarningCollector): void {
    let open: { at: number; measure: PartMeasure; start: EndingStart } | undefined

    measures.forEach((measure, at) => {
      const [start, ...laterStarts] = this.#starts.get(at) ?? []
      const [stop, ...laterStops] = this.#stops.get(at) ?? []
      // An empty number says the times are not known, so the first stop that
      // gives them is the one the others are compared with.
      const numbered = [stop, ...laterStops].find((one) => one && writtenTimes(one.element) !== '')
      for (const [name, differing] of [
        ['start', laterStarts.filter((one) => start && !restatesStart(start, one))],
        [
          'stop',
          laterStops.filter(
            (one) =>
              (stop && !restatesStop(stop, one)) ||
              (numbered && !restatesNumbers(numbered.element, one.element)),
          ),
        ],
      ] as const) {
        for (const { element, writtenIn, place } of differing) {
          warnings.addAt(
            place,
            'inconsistent:barline',
            `Two barlines of this measure state different ending ${name}s. The first is the one ` +
              'converted.',
            { part: this.#partId, measure: writtenIn + 1 },
            element,
          )
        }
      }
      if (start) {
        if (open) {
          warnings.add(
            'unclosed:ending',
            'An ending starts where one is already open, and the first is not carried over.',
            { part: this.#partId, measure: open.at + 1 },
            open.start.element,
          )
        }
        open = { at, measure, start }
      }

      if (!stop) return
      if (!open) {
        warnings.add(
          'unclosed:ending',
          'An ending stops where none had started, and is not carried over.',
          { part: this.#partId, measure: at + 1 },
          stop.element,
        )
        return
      }

      const { numbers, color, element: opening } = open.start
      if (numbered && !restatesNumbers(opening, numbered.element)) {
        const written = (ending: XmlElement): string => peekAttribute(ending, 'number') ?? ''
        warnings.addAt(
          numbered.place,
          'inconsistent:barline',
          `An ending is numbered "${written(opening)}" where it starts and ` +
            `"${written(numbered.element)}" where it stops. The first is the one converted.`,
          { part: this.#partId, measure: numbered.writtenIn + 1 },
          numbered.element,
          'number',
        )
      }
      if (stop.color !== undefined && stop.color !== color) {
        warnings.add(
          'unrepresentable:attribute',
          'The end of an ending is drawn in another color than its start, and MNX states one ' +
            'for the whole bracket. The color of the start is the one converted.',
          { part: this.#partId, measure: at + 1 },
          stop.element,
          'color',
        )
      }
      // Counted inclusively: an ending opening and closing in one measure
      // covers that one measure.
      open.measure.global.ending = {
        value: {
          duration: at - open.at + 1,
          numbers,
          open: stop.open,
          ...(color !== undefined ? { color } : {}),
        },
        element: open.start.element,
      }
      open = undefined
    })

    if (open) {
      warnings.add(
        'unclosed:ending',
        'An ending starts where nothing ends it, and is not carried over.',
        { part: this.#partId, measure: open.at + 1 },
        open.start.element,
      )
    }
  }
}
