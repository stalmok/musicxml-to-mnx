// Reading an <attributes> block: what is in force from here on, and the clefs
// drawn at this point.
//
// A measure may carry more than one of these, because a clef can change
// partway through, so what they declare is folded into the measure in the
// order they are met.

import { MusicXMLError } from '../../errors.js'
import type { DocumentPath } from '../../errors.js'
import type { Fraction } from '../../fraction.js'
import type {
  Clef,
  PitchedClefSign,
  Key,
  OttavaAmount,
  TimeSignature,
  TimeUnit,
} from '../../model/score.js'
import { WarningCollector } from '../shared/collector.js'
import { readColor } from '../shared/color.js'
import type { XmlElement } from '../../xml/parse.js'
import {
  attribute,
  child,
  children,
  peekAttribute,
  requireChild,
  text,
  trimmedText,
} from '../../xml/tree.js'
import { ElementReader } from '../shared/element.js'
import type { Stated } from '../shared/element.js'
import { readDivisions } from '../part/divisions.js'
import {
  parseWholeNumber,
  readAttributeInRange,
  readInteger,
  readIntegerInRange,
} from '../shared/numbers.js'
import { MOST_STAVES, readTransposes } from '../part/partTransposition.js'
import { staffLinesOf, staffPositionOfLine } from '../part/state.js'
import type { PartState } from '../part/state.js'
import { readStrings } from '../part/stringTunings.js'
import type { TuningStatement } from '../part/stringTunings.js'
import { recogniser } from '../shared/tables.js'
import { elementLoss, reportHidden } from '../shared/unrepresentable.js'
import { ReadingContext } from '../shared/readingContext.js'
import type { ReadClef, ReadStaffConfig } from '../shared/unfinished.js'

// A recogniser narrows the value it accepts to the model's type, so a
// validated value reaches the writer without a cast. Each list and the model's
// union are checked against each other in both directions.
const isPitchedClefSign = recogniser<PitchedClefSign>({ C: true, F: true, G: true })

// The clef signs that place no pitch. A rest or an unpitched note placed by
// <display-step> reads against the clef in force, so each is held in force as
// the treble clef. That is how a percussion staff is read: bass drum on the
// bottom space and snare on the third are treble-clef positions.
//
// The <line> such a clef states is where the clef is drawn. MusicXML places
// pitches by the line for the G, F and C signs only.
//
// A percussion clef is written with MNX's percussion sign. A TAB staff's lines
// are strings and its notes are pitched, and jianpu uses numbers in place of a
// staff. Neither is written, and the sign is reported.
const UNPITCHED_CLEF_SIGNS: ReadonlySet<string> = new Set(['percussion', 'TAB', 'jianpu'])
const isTimeUnit = recogniser<TimeUnit>({
  1: true,
  2: true,
  4: true,
  8: true,
  16: true,
  32: true,
  64: true,
  128: true,
})

// The line a clef sits on when it states none, per MusicXML's defaults.
const DEFAULT_CLEF_LINES: Record<PitchedClefSign, number> = { G: 2, F: 4, C: 3 }

/** What one <attributes> block declared. */
export interface AttributesReading {
  /**
   * Every key and time signature the block states. A statement MNX cannot
   * carry, such as senza misura or a non-traditional key, has no value, which
   * differs from no statement. The measure settles what the staves state.
   *
   * A key is the one the player reads. The measure moves it to the key the
   * music sounds in, once it knows the transposition the notes are read in.
   */
  keys: readonly StaffSignature<Key>[]
  times: readonly StaffSignature<TimeSignature>[]
  /** The first time signature the block states that MNX can hold. */
  time: TimeSignature | undefined
  clefs: Stated<ReadClef>[]
  /** The staves this block starts drawing with a line count of their own. */
  staffConfigs: Stated<ReadStaffConfig>[]
  /** Where the block tunes the strings, once for each staff it tunes. */
  tunings: TuningStatement[]
  /**
   * Every multi-measure rest span this block states, as a count of measures
   * starting at this one. A block may state one per staff, and the measure
   * checks whether they agree.
   */
  multimeasureRests: Stated<number>[]
  /**
   * Every measure repeat edge this block states: the pattern length of a sign
   * starting here, or a stop naming this the first measure without one.
   */
  measureRepeats: MeasureRepeatReading[]
}

/**
 * A key or time signature one block states, and the staff it states it for.
 * MusicXML allows one per staff, told apart by a "number" attribute, and a
 * block written without one speaks for every staff.
 */
export interface StaffSignature<T> {
  /** The staff it is stated for, or nothing where it speaks for every one. */
  staff: number | undefined
  /** What it states, or nothing where MNX cannot hold what it states. */
  value: T | undefined
  /**
   * How many staves the part had where this was read. A block later in the
   * measure can raise the count, and a statement speaks only for the staves
   * that stood when it was made.
   */
  staves: number
  /** The <key> or <time> stating it. */
  element: XmlElement
}

/**
 * A measure repeat sign starting at this measure, or stopping before it,
 * scoped to one staff. An edge written without a <measure-style> "number"
 * speaks for every staff of the part, and is read as one edge per staff.
 */
export type MeasureRepeatReading = (
  { edge: 'start'; measures: number; staff: number } | { edge: 'stop'; staff: number }
) & {
  /** The <measure-repeat> stating the edge. */
  element: XmlElement
}

// The one <staff-size> that states the default: a hundred percent of the
// work's scaling, written with or without a fraction. Matched as text rather
// than through Number(), which also reads "1e2" as a hundred.
const DEFAULT_STAFF_SIZE = /^\+?0*100(?:\.0*)?$/

export function readAttributes(
  element: ElementReader,
  state: PartState,
  // Where the measure's cursor has reached, which is where a clef declared
  // here is drawn: a clef can change partway through a measure.
  position: Fraction,
  context: ReadingContext,
): AttributesReading {
  const divisionsElement = element.child('divisions')
  if (divisionsElement) {
    state.divisions = { value: readDivisions(divisionsElement, context.path), assumed: false }
  }

  const stavesElement = element.child('staves')
  if (stavesElement) {
    const had = state.staves.count
    state.staves.count = readIntegerInRange(stavesElement, context.path, 1, MOST_STAVES)
    state.staves.most = Math.max(state.staves.most, state.staves.count)
    // MNX states one count for the part, and a system layout leaves out the
    // staves dropped there.
    const [fewer, more] = [Math.min(had, state.staves.count), Math.max(had, state.staves.count)]
    for (let staff = fewer + 1; staff <= more; staff += 1) {
      const dropped = staff > state.staves.count
      state.hiddenStaves.take(staff, dropped, 'staves', position, stavesElement, context.location)
    }
    // A staff the part gains takes the signatures its first staff has in
    // force, also where it is one the part dropped before. Its clef and line
    // count stay as they were: MNX keeps every staff for the whole part, so
    // those stay in force in the output while the staff is dropped.
    const { staffKeys, staffTimes } = state.signatures
    for (let staff = had + 1; staff <= state.staves.count; staff += 1) {
      staffKeys.set(staff, staffKeys.get(1))
      staffTimes.set(staff, staffTimes.get(1))
    }
  }

  // The count of a part's instruments. The parts of a part split at each
  // change of instrument state it. MusicXML allows one <instruments>.
  const instruments = child(element.element, 'instruments')
  if (instruments) {
    element.readWhole(instruments)
    // A part is played by one instrument unless it states otherwise.
    if (parseWholeNumber(trimmedText(instruments)) !== 1) {
      state.instruments.hold(instruments, context.location)
    }
  }

  // Each statement in <staff-details> is read on its own, and the sweep
  // reports the rest by name. A hidden staff is left out of the layout of its
  // system, and the space print-spacing keeps open for it has no home.
  // The line count goes into the measure's staffConfigs. The size has no home
  // unless it states the default. MusicXML allows one <staff-details> per
  // staff, and one <staff-lines> in each.
  const staffConfigs: Stated<ReadStaffConfig>[] = []
  const tunings: TuningStatement[] = []
  for (const details of element.blocks('staff-details')) {
    // Not bounded to the part's staves: MusicXML numbers a staff with any
    // positive integer. A line count for a staff past the part's staves is
    // reported below.
    const named = readAttributeInRange(
      details.element,
      'number',
      context.path,
      1,
      Number.MAX_SAFE_INTEGER,
    )
    const drawn = attribute(details.element, 'print-object')
    if (drawn !== undefined) {
      state.hiddenStaves.take(
        named ?? 1,
        drawn === 'no',
        'staff-details',
        position,
        details.element,
        context.location,
      )
    }
    if (drawn !== 'no' || peekAttribute(details.element, 'print-spacing') !== 'yes') {
      attribute(details.element, 'print-spacing')
    }
    // MusicXML states a non-negative count, and MNX can draw a staff with no
    // lines. MNX holds a config in force until another replaces it, so a
    // count is carried only where it changes.
    const lines = details.child('staff-lines')
    if (lines) {
      const count = readIntegerInRange(lines, context.path, 0, Number.MAX_SAFE_INTEGER)
      const staff = named ?? 1
      if (staff > state.staves.count) {
        // Reported, not refused. If it were carried over with no staff
        // number, a count for staff 7 of a one-staff part would redraw its
        // only staff.
        context.report(
          'inconsistent:staff',
          `A staff line count is stated for staff ${String(staff)}, and this part is ` +
            `written on ${String(state.staves.count)}. It is not carried over.`,
          lines,
        )
      } else if (staffLinesOf(state, staff) !== count) {
        // A height is measured from the middle of the staff, which moves with
        // the count. The clef in force keeps the position it was written at,
        // so the notes keep their heights. Restating the clef here would move
        // them, and is not built.
        if (state.staves.clefs.has(staff)) {
          context.report(
            'unsupported:element',
            'A staff changes how many lines it is drawn with, and no clef is restated ' +
              'on it. The notes on it keep the heights the clef in force gives them.',
            lines,
          )
        }
        state.staves.lines.set(staff, count)
        staffConfigs.push({
          value: {
            lines: count,
            // Stated only where the part has more than one staff, as for a clef.
            staff: state.staves.count > 1 ? named : undefined,
            position,
          },
          element: lines,
        })
      }
    }
    // MusicXML allows one <staff-tuning> per line of the staff.
    const staff = named ?? 1
    const stated = lines && parseWholeNumber(trimmedText(lines))
    const tuning = readStrings(details, stated ?? state.staves.lines.get(staff), context)
    if (tuning && staff > state.staves.count) {
      context.report(
        'inconsistent:staff',
        `A string tuning is stated for staff ${String(staff)}, and this part is written on ` +
          `${String(state.staves.count)}. It is not carried over.`,
        tuning.element,
      )
    } else if (tuning) {
      const statement: TuningStatement = { staff, position, tuning: { kind: 'whole', ...tuning } }
      state.tunings.add(statement)
      tunings.push(statement)
    }
    // <staff-size> is a percentage of the default scaling, so 100 loses
    // nothing. MusicXML allows one per <staff-details>. The sweep reports its
    // scaling attribute.
    const size = details.child('staff-size')
    if (size && !DEFAULT_STAFF_SIZE.test(trimmedText(size))) {
      const loss = elementLoss('staff-size')
      context.report(loss.code, `<staff-size> ${loss.ending}`, size)
    }
  }

  // Read ahead of the measure, which moves each note by its place in time.
  // Read here for the values the source has wrong and for the sweep.
  for (const { element: transpose, unspelled } of readTransposes(
    element,
    state.staves.count,
    context.path,
  )) {
    if (!unspelled) continue
    context.report(
      'missing:diatonic',
      'A <transpose> by a tritone states no <diatonic>, so whether it moves a note by a fourth ' +
        'or by a fifth is not known. It is converted as a fourth.',
      transpose,
    )
  }

  // MusicXML allows one key and one time signature per staff, and MNX states
  // them for the whole score. The measure settles what the staves state,
  // because it sees the other blocks.
  //
  // Read as blocks, so the sweep reports what these readers skip inside a
  // <key>, <time> or <clef>.
  const keys = statedPerStaff(element.blocks('key'), state, context.path, (found) =>
    readKey(found, context),
  )
  const times = statedPerStaff(element.blocks('time'), state, context.path, (found) =>
    readTime(found, context),
  )
  const metered = times
    .map((stated) => stated.value)
    .filter((time): time is TimeSignature => time !== undefined)

  return {
    keys,
    times,
    time: metered[0],
    clefs: element
      .blocks('clef')
      .map((found) => {
        const clef = readClef(found, state, position, context)
        return clef && { value: clef, element: found.element }
      })
      .filter((clef) => clef !== undefined),
    staffConfigs,
    tunings,
    // MusicXML allows one <measure-style> per staff, so every block is read.
    ...element
      .blocks('measure-style')
      .map((found) => readMeasureStyle(found, state, context))
      .reduce(
        (all, reading) => ({
          multimeasureRests: [...all.multimeasureRests, ...reading.multimeasureRests],
          measureRepeats: [...all.measureRepeats, ...reading.measureRepeats],
        }),
        { multimeasureRests: [], measureRepeats: [] } as MeasureStyleReading,
      ),
  }
}

interface MeasureStyleReading {
  multimeasureRests: Stated<number>[]
  measureRepeats: MeasureRepeatReading[]
}

/**
 * What each block of a key or time signature states, and the staff it states
 * it for. The numbers are read before the values, so a block naming a staff
 * the part does not have is refused before anything is read out of one.
 */
function statedPerStaff<T>(
  blocks: readonly ElementReader[],
  state: PartState,
  path: DocumentPath,
  read: (block: ElementReader) => T | undefined,
): StaffSignature<T>[] {
  const numbers = blocks.map((block) =>
    readAttributeInRange(block.element, 'number', path, 1, state.staves.count),
  )
  return blocks.map((block, index) => ({
    // On a one-staff part, a number states the signature of the whole part.
    // A clef number works the same way. A later block can add a second
    // staff. The earlier signature then applies to that staff too. A second
    // signature stated beside it contradicts the part.
    staff: state.staves.count > 1 ? numbers[index] : undefined,
    value: read(block),
    staves: state.staves.count,
    element: block.element,
  }))
}

// The longest pattern MNX states for a measure repeat. MusicXML sets no
// upper bound, so a longer one has no home in MNX.
export const LONGEST_MNX_REPEAT = 4

/**
 * The measure-style children converted are <multiple-rest>, a multi-measure
 * rest spanning this many measures counting the one carrying it, and
 * <measure-repeat>, the simile sign. The others (beat-repeat, slash) are
 * left unread here and reported by the unread-child sweep.
 */
function readMeasureStyle(
  element: ElementReader,
  state: PartState,
  context: ReadingContext,
): MeasureStyleReading {
  const reading: MeasureStyleReading = { multimeasureRests: [], measureRepeats: [] }

  // The staff this block speaks for, or every staff of the part without a
  // number. Bounded like a clef's.
  const named = readAttributeInRange(element.element, 'number', context.path, 1, state.staves.count)
  const staves =
    named !== undefined ? [named] : Array.from({ length: state.staves.count }, (_, i) => i + 1)

  // MusicXML allows one child in a <measure-style>, so child() is correct.
  const rest = element.child('multiple-rest')
  if (rest) {
    // use-symbols="yes" asks for the stacked rest symbols rather than the
    // single bar. MNX has no way to state the drawing, so the choice is lost.
    if (attribute(rest, 'use-symbols') === 'yes') {
      context.report(
        'unrepresentable:multiple-rest-symbols',
        'A multi-measure rest is drawn with the stacked rest symbols, which MNX cannot ' +
          'ask for. The rest is converted and drawn the default way.',
        rest,
      )
    }

    // MusicXML states a positive integer. The upper bound rejects a corrupt
    // file.
    reading.multimeasureRests.push({
      value: readIntegerInRange(rest, context.path, 1, 100_000),
      element: rest,
    })
  }

  const repeat = element.child('measure-repeat')
  if (repeat) {
    const edge = attribute(repeat, 'type')
    if (edge !== 'start' && edge !== 'stop') {
      throw new MusicXMLError('A <measure-repeat> must say whether it starts or stops the sign.', {
        path: context.path,
        line: repeat.line,
      })
    }
    if (edge === 'stop') {
      // A stop restates the count of the sign it closes.
      text(repeat)
      for (const staff of staves) {
        reading.measureRepeats.push({ edge: 'stop', staff, element: repeat })
      }
    } else {
      // The content is a positive integer or empty, and an empty sign is the
      // one-measure sign. The upper bound rejects a corrupt file.
      const measures =
        trimmedText(repeat) === '' ? 1 : readIntegerInRange(repeat, context.path, 1, 1000)

      // The slash count changes the glyph, which MNX has no way to ask for.
      // Read before the pattern is judged, so a sign dropped whole takes the
      // slashes with it rather than leaving them to be reported alone.
      const slashes = attribute(repeat, 'slashes')

      if (measures > LONGEST_MNX_REPEAT) {
        context.report(
          'unrepresentable:measure-repeat',
          `A measure repeat sign repeats ${String(measures)} measures, and MNX states a ` +
            'pattern of at most four. The sign is not carried over.',
          repeat,
        )
        // The source drew a new sign on these staves, so whatever they were
        // drawing stopped. Staves the sign does not name are left running.
        for (const staff of staves) {
          reading.measureRepeats.push({ edge: 'stop', staff, element: repeat })
        }
        return reading
      }

      if (slashes !== undefined && slashes !== '1') {
        context.report(
          'unrepresentable:measure-repeat-slashes',
          `A measure repeat sign is drawn with ${slashes} slashes, which MNX cannot ` +
            'ask for. The repeat is converted and drawn the default way.',
          repeat,
        )
      }

      for (const staff of staves) {
        reading.measureRepeats.push({ edge: 'start', measures, staff, element: repeat })
      }
    }
  }

  return reading
}

function readKey(element: ElementReader, context: ReadingContext): Key | undefined {
  reportHidden(element.element, context)

  // A key without <fifths> is non-traditional, spelled as individual altered
  // steps, which MNX has no way to state. The notes still sound right,
  // because each carries its own <alter>.
  const fifths = element.child('fifths')
  if (!fifths) {
    // The spelling elements are what the one warning below is about, so they
    // are accounted for here rather than reported one by one on top of it.
    element.skip('key-step', 'key-alter', 'key-accidental')
    context.report(
      'unrepresentable:non-traditional-key',
      'A key signature written as individual altered steps cannot be stated in MNX, ' +
        'which counts fifths. The signature is not converted; the notes still sound right.',
      element.element,
    )
    return undefined
  }

  // Anything else a key carries (a <mode>, the <cancel> of a courtesy
  // signature, a per-accidental <key-octave>) has no home in MNX's
  // fifths-only key, and is reported by the unread-child sweep.

  // Beyond eleven fifths a key signature cannot be written, so a larger
  // value is a corrupt file.
  const color = readColor(element.element, context)?.toLowerCase()
  return {
    fifths: readIntegerInRange(fifths, context.path, -11, 11),
    ...(color !== undefined ? { color } : {}),
  }
}

/**
 * The first metered time signature an <attributes> block states, read with
 * nothing reported. MusicXML allows one <time> per staff in a block, and the
 * first metered one is the one in force, as where the part is read.
 */
export function firstTimeStated(block: XmlElement): TimeSignature | undefined {
  const unreported = new ReadingContext(new WarningCollector(), {}, [])
  return children(block, 'time')
    .map((time) => readTime(new ElementReader(time), unreported))
    .find((read) => read !== undefined)
}

function readTime(element: ElementReader, context: ReadingContext): TimeSignature | undefined {
  reportHidden(element.element, context)

  // <senza-misura> writes unmetered music, which MNX cannot state, so it
  // reads as a statement with no value. The measure reports it, because the
  // result depends on what else the measure states. Its text, the symbol it
  // is drawn with, goes with that report.
  const senzaMisura = element.child('senza-misura')
  if (senzaMisura) {
    text(senzaMisura)
    return undefined
  }

  // A composite meter such as 3+2/8 is written as several beats-and-beat-type
  // pairs. MNX states one count and unit, and the first pair alone would make
  // the measure too short, so it is refused.
  const beatsElements = element.children('beats')
  if (beatsElements.length > 1) {
    throw new MusicXMLError(
      'A composite time signature, written as several beats-and-beat-type pairs, ' +
        'cannot be stated in MNX, which states one count and unit.',
      { path: context.path, line: element.line },
    )
  }

  const beatsElement = beatsElements[0] ?? requireChild(element.element, 'beats', context.path)
  const count = readInteger(beatsElement, context.path)
  if (count <= 0) {
    throw new MusicXMLError(`A time signature has ${String(count)} beats.`, {
      path: context.path,
      line: element.line,
    })
  }

  const unitElement =
    element.child('beat-type') ?? requireChild(element.element, 'beat-type', context.path)
  const unit = readInteger(unitElement, context.path)
  if (!isTimeUnit(unit)) {
    throw new MusicXMLError(
      `A time signature's unit of ${String(unit)} cannot be written as a note value.`,
      { path: context.path, line: unitElement.line },
    )
  }

  // An interchangeable meter offers a second reading of the same measures.
  // MNX states one, so the primary is converted and the alternative reported.
  const interchangeable = element.child('interchangeable')
  if (interchangeable) {
    element.readWhole(interchangeable)
    context.report(
      'unrepresentable:interchangeable-time',
      'A time signature states a second, interchangeable meter, and MNX states one ' +
        'count and unit. The primary meter is converted; the alternative is not.',
      element.element,
    )
  }

  const display = readTimeDisplay(element.element, context)
  const hidden = attribute(element.element, 'print-object') === 'no'
  return hidden ? { count, unit, display, hidden } : { count, unit, display }
}

// The glyph a time signature is drawn with, where it is not drawn as numbers.
// MNX draws a C, a cut C, or the numbers; the other MusicXML symbols draw the
// meter a way it has no equivalent for, so each is reported.
function readTimeDisplay(
  element: XmlElement,
  context: ReadingContext,
): 'common' | 'cut' | undefined {
  const symbol = attribute(element, 'symbol')
  if (symbol === undefined) return undefined
  if (symbol === 'common') return 'common'
  if (symbol === 'cut') return 'cut'
  // "normal" is the numbers, which is MNX's default: stating it loses nothing.
  if (symbol === 'normal') return undefined
  context.report(
    'unrepresentable:time-symbol',
    `A <time> is drawn with the "${symbol}" symbol, and MNX draws a time signature ` +
      'as a common or cut sign or its numbers. The numbers are the ones drawn.',
    element,
  )
  return undefined
}

/**
 * The octave amounts an MNX clef states. MNX also allows 0, which the model
 * leaves undefined.
 */
export const CLEF_OCTAVES = [1, 2, 3, -1, -2, -3] as const satisfies readonly OttavaAmount[]

function readClef(
  element: ElementReader,
  state: PartState,
  position: Fraction,
  context: ReadingContext,
): ReadClef | undefined {
  const hidden = attribute(element.element, 'print-object') === 'no'
  const written = trimmedText(
    element.child('sign') ?? requireChild(element.element, 'sign', context.path),
  )
  // MusicXML 4.0 deprecates "none" for print-object="no", and reads the staff
  // as treble, so it is a hidden treble clef on the treble line whatever line
  // it names.
  const none = written === 'none'
  const sign = none ? 'G' : written
  const hide = hidden || none
  const pitched = isPitchedClefSign(sign)
  if (!pitched && !UNPITCHED_CLEF_SIGNS.has(sign)) {
    throw new MusicXMLError(`The "${sign}" clef cannot be represented in MNX.`, {
      path: context.path,
      line: element.line,
    })
  }

  const lineElement = element.child('line')
  const color = readColor(element.element, context)?.toLowerCase()
  const colored = color !== undefined ? { color } : {}

  if (!pitched) {
    // Held in force so that whatever the staff places by <display-step> is
    // still placed, at the height the treble clef gives it. MusicXML reads a
    // height on a percussion staff as if in treble clef with G4 on the second
    // line, whatever line the clef below is drawn on.
    const named = readAttributeInRange(
      element.element,
      'number',
      context.path,
      1,
      state.staves.count,
    )
    state.staves.clefs.set(named ?? 1, {
      sign: 'G',
      staffPosition: staffPositionOfLine(DEFAULT_CLEF_LINES.G, staffLinesOf(state, named)),
      octave: 0,
    })

    if (sign === 'percussion') {
      // MNX's staffPosition is where the clef is drawn, and a percussion clef
      // names no note, so the source's line is carried through. The heights
      // on the staff do not move with it: a kit note carries its own, and a
      // rest placed by <display-step> reads against the treble clef held in force
      // above.
      //
      // Read with no range: a percussion staff may have more or fewer than
      // five lines, and a clef may sit outside the staff. A clef with no line
      // is drawn on the middle of the staff.
      return {
        sign: 'P',
        staffPosition: lineElement
          ? staffPositionOfLine(readInteger(lineElement, context.path), staffLinesOf(state, named))
          : 0,
        staff: state.staves.count > 1 ? named : undefined,
        position,
        octave: readClefOctave(element, context),
        hide,
        ...colored,
      }
    }

    // The warning covers the clef whole, its line and octave change included.
    element.skip('line', 'clef-octave-change')
    context.report(
      'unrepresentable:clef-sign',
      `A "${sign}" clef heads a staff, and MNX has no such clef. The staff ` +
        'is converted without a clef.',
      element.element,
    )
    return undefined
  }

  // Read with no range: MusicXML draws a clef outside the lines of its staff
  // by the same value, such as a C clef in the middle of a grand staff, and a
  // staff may be drawn on other than five lines.
  const stated = lineElement ? readInteger(lineElement, context.path) : undefined
  const line = stated !== undefined && !none ? stated : DEFAULT_CLEF_LINES[sign]

  // Bounded to the part's staves, because a clef on a staff the part does not
  // have belongs nowhere. The staff is stated only where the part has more
  // than one.
  const named = readAttributeInRange(element.element, 'number', context.path, 1, state.staves.count)
  const staff = state.staves.count > 1 ? named : undefined

  // MusicXML counts staff lines from 1 at the bottom; MNX counts staff steps
  // from 0 at the middle of the staff, which moves with the line count.
  const staffPosition = staffPositionOfLine(line, staffLinesOf(state, named))

  const octave = readClefOctave(element, context)

  // Kept in force on its staff so a later rest placed by <display-step> reads
  // its height against the right clef. A single-staff part names no staff, so
  // its one clef is held under staff 1.
  state.staves.clefs.set(staff ?? 1, { sign, staffPosition, octave: octave?.amount ?? 0 })

  return { sign, staffPosition, staff, position, octave, hide, ...colored }
}

/**
 * The octave a clef is transposed by for drawing, as a treble-8 sits an
 * octave lower. MNX carries the amount as an ottava of at most three octaves
 * either way, on any sign. A larger change is valid MusicXML with no home in
 * MNX, so the clef is drawn at pitch and the loss is reported.
 */
function readClefOctave(element: ElementReader, context: ReadingContext): Clef['octave'] {
  const octaveElement = element.child('clef-octave-change')
  const change = octaveElement ? readInteger(octaveElement, context.path) : 0
  const amount = CLEF_OCTAVES.find((octave) => octave === change)
  if (amount === undefined && change !== 0) {
    context.report(
      'unrepresentable:clef-octave',
      `A clef is transposed by ${String(change)} octaves, and MNX states an ottava of ` +
        'at most three. The clef is converted at pitch, without the transposition.',
      element.element,
    )
  }
  // MusicXML has no way to hide the 8 or 15 of a clef-octave-change.
  return amount !== undefined ? { amount, shown: true } : undefined
}
