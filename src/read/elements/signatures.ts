// Settling key and time signatures. MusicXML states one per staff, anywhere
// in a measure, and in each part; MNX states one key and one time signature
// for the whole score, only where a measure begins. A measure collects every
// statement it reads, and settles them once it is whole. A statement after the
// start is held for the next measure. PartSignatures reports what is still
// held at the end of the part. The parts' keys and time signatures are then
// settled against each other.
//
// Before any part is read, every part's time signatures are read ahead, so a
// part that states none runs to the barline the other parts state.

import { unlessRefused } from '../../errors.js'
import { compareFractions, fraction } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { Key, NoteValue, TimeSignature, Transposition } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, children, peeking, requireChild } from '../../xml/tree.js'
import { firstTimeStated } from './attributes.js'
import type { AttributesReading, StaffSignature } from './attributes.js'
import type { ReportContext, WarningCollector } from '../shared/collector.js'
import { ASSUMED_DIVISIONS } from '../part/divisions.js'
import { lengthOf } from '../shared/duration.js'
import type { EarlyRests } from '../shared/earlyRests.js'
import type { KeysAcrossParts, ReadGlobalMeasure, TimeDifference } from '../part/globalMeasures.js'
import { walkMeasure } from './measureWalk.js'
import { KEY, lengthOfTime, reportLate, sameMeter, TIME } from '../part/partSignatures.js'
import type { HeldSignature, SignatureKind } from '../part/partSignatures.js'
import type { PartState } from '../part/state.js'
import {
  concertFifths,
  keyFifthsFlipAt,
  sameTransposition,
  writtenFifths,
  writtenFifthsWithFlip,
} from '../shared/transposition.js'
import type { ReadingContext } from '../shared/readingContext.js'
import type { GracedMark } from '../shared/unfinished.js'

/**
 * A key or time signature stated after the start of a measure. A statement
 * MNX cannot carry, such as senza misura or a non-traditional key, states none.
 */
export interface LateSignature<T> {
  value: T | undefined
  at: Fraction
  /** The <key> or <time> stating it. */
  element: XmlElement
}

/**
 * What the blocks at one point of a measure state about one signature: every
 * statement they make there.
 */
interface StatedAt<T> {
  at: Fraction
  /** The first statement, where staves that disagree are reported. */
  first: XmlElement
  statements: StaffSignature<T>[]
}

/** What a measure converts once its signatures are settled. */
export interface SettledSignatures {
  key: Key | undefined
  /**
   * The keys the measure writes after its start or after grace notes there. The last
   * is for the next measure.
   */
  lateKeys: readonly LateSignature<Key>[]
  time: TimeSignature | undefined
}

/**
 * Every key and time signature one measure states, collected as the measure
 * is walked and settled once it is whole.
 */
export class MeasureSignatures {
  readonly #state: PartState
  readonly #context: ReadingContext
  #key: Key | undefined
  #time: TimeSignature | undefined
  // Whether an <attributes> block has spoken on each. Kept apart from the
  // values, because a statement MNX cannot carry, such as senza misura or a
  // non-traditional key, reads as a statement with no value, and a later
  // block in the same measure may not overwrite it.
  #keySettled = false
  #timeSettled = false
  // Key and time signatures stated after the measure start.
  readonly #lateKeys: LateSignature<Key>[] = []
  // Keys stated at the measure start, and where each stands among grace notes there.
  readonly #startKeys: { place: GracedMark; stated: LateSignature<Key> }[] = []
  readonly #lateTimes: LateSignature<TimeSignature>[] = []
  // Every key and time signature stated where the measure begins, whichever
  // block states it, settled once the measure is whole.
  readonly #keyGroups: StatedAt<Key>[] = []
  readonly #timeGroups: StatedAt<TimeSignature>[] = []
  // Every unmetered statement the measure makes, reported once the measure
  // has settled what it converts.
  readonly #unmetered: XmlElement[] = []

  constructor(state: PartState, context: ReadingContext) {
    this.#state = state
    this.#context = context
  }

  /**
   * Takes what one <attributes> block states, which stands at `at` in the
   * measure. `place` says where it stands among grace notes there, once they
   * are read.
   */
  add(reading: AttributesReading, at: Fraction, place: GracedMark): void {
    const atStart = compareFractions(at, fraction(0)) === 0
    const [firstKey] = reading.keys
    if (firstKey) {
      this.#addKeys(reading.keys, at, place, firstKey.element)
    }
    for (const stated of reading.times) {
      if (stated.value === undefined) {
        this.#unmetered.push(requireChild(stated.element, 'senza-misura', this.#context.path))
      }
    }
    const [firstTime] = reading.times
    if (firstTime) {
      this.#statedAt(this.#timeGroups, at, firstTime.element).statements.push(...reading.times)
      if (atStart) {
        // A second statement at the start changes nothing. A senza-misura
        // statement clears it: the music is unmetered from here on, whatever
        // was in force before.
        if (!this.#timeSettled) this.#time = reading.time
        this.#timeSettled = true
      } else {
        this.#lateTimes.push({
          value: reading.time,
          at,
          element: statingOf(reading.times, firstTime.element),
        })
      }
    }
  }

  /**
   * Moves the keys stated at one point to the keys the music sounds in, with
   * the transposition in force there, and settles where each stands.
   */
  #addKeys(
    written: readonly StaffSignature<Key>[],
    at: Fraction,
    place: GracedMark,
    first: XmlElement,
  ): void {
    const { transposition } = this.#state
    const keys = written.map((stated) =>
      stated.value
        ? {
            ...stated,
            value: {
              ...stated.value,
              fifths: transposition.concertFifths(stated.value.fifths, at, first),
            },
          }
        : stated,
    )
    const group = this.#statedAt(this.#keyGroups, at, first)
    group.statements.push(...keys)
    const key = keys.map((stated) => stated.value).find((stated) => stated !== undefined)
    if (key) {
      transposition.keyConverted(at, first, this.#context.location, statingOf(keys, first))
    }
    const stated = { value: key, at, element: statingOf(keys, first) }
    if (compareFractions(at, fraction(0)) === 0) {
      if (!this.#keySettled) this.#key = key
      this.#keySettled = true
      this.#startKeys.push({ place, stated })
    } else {
      this.#lateKeys.push(stated)
    }
  }

  /**
   * Settles what the measure converts and reports what it loses. `end` is
   * the furthest the measure's cursor ran, and `scoreTime` the time signature
   * MNX has in force in the measure, whichever part states it.
   */
  settle(end: Fraction, scoreTime: TimeSignature | undefined): SettledSignatures {
    const state = this.#state
    const signatures = state.signatures
    const context = this.#context
    // Settled with the measure whole, so a staff stated in a block of its own
    // stands beside the staves the blocks around it state.
    for (const group of inTime(this.#keyGroups)) {
      settleStated(KEY, group, this.#key, state.staves.count, signatures.staffKeys, context)
      reportKeyColors(group, context)
    }
    for (const group of inTime(this.#timeGroups)) {
      settleStated(TIME, group, this.#time, state.staves.count, signatures.staffTimes, context)
    }

    // A measure stating none, or one MNX cannot carry, leaves the one before
    // in force.
    const key = opening(
      KEY,
      signatures.heldKey,
      { settled: this.#keySettled, value: this.#key },
      context.warnings,
    )
    signatures.convertedKey = key ?? signatures.convertedKey
    const lateKeys = inTime(this.#lateKeys)
    signatures.heldKey = holdLate(KEY, lateKeys, signatures.convertedKey, end, context)
    const time = opening(
      TIME,
      signatures.heldTime,
      { settled: this.#timeSettled, value: this.#time },
      context.warnings,
    )
    signatures.convertedTime = time ?? signatures.convertedTime
    signatures.heldTime = holdLate(
      TIME,
      inTime(this.#lateTimes),
      signatures.convertedTime,
      end,
      context,
    )

    // Unmetered music is a loss whatever the measure converts. What it says
    // depends on that: a measure stating a time signature beside the unmetered
    // one, and one carrying an unmetered statement past its start, are both
    // converted with a meter the music they cover does not have. Measured
    // against the meter in force in the score, not the measure's own statement,
    // because a measure stating none keeps the one before it, and another part
    // can state one.
    for (const senzaMisura of this.#unmetered) {
      context.report(
        'unrepresentable:senza-misura',
        'This music is written senza misura, and MNX states meter as a time signature ' +
          `or nothing. The measure is converted with ${
            scoreTime ? 'the time signature in force' : 'no time signature'
          }.`,
        senzaMisura,
      )
    }

    const afterGraceNotes = this.#startKeys
      .filter(({ place }) => place.graceIndex === 0)
      .map(({ stated }) => stated)
    return { key, lateKeys: [...afterGraceNotes, ...lateKeys], time }
  }

  #statedAt<T>(groups: StatedAt<T>[], at: Fraction, first: XmlElement): StatedAt<T> {
    const opened = groups.find((group) => compareFractions(group.at, at) === 0)
    if (opened) return opened
    const group: StatedAt<T> = { at, first, statements: [] }
    groups.push(group)
    return group
  }
}

/**
 * What a measure states, in time. Each voice is written from the start of the
 * measure, so what the source writes last can come first. At one point the
 * order of the source stands.
 */
function inTime<T extends { at: Fraction }>(stated: readonly T[]): T[] {
  return [...stated].sort((a, b) => compareFractions(a.at, b.at))
}

/**
 * The signature a measure opens with: its own, stated at its start, or else
 * the one the measure before held for it. The held one is reported where it
 * is a loss.
 */
function opening<T>(
  kind: SignatureKind<T>,
  held: HeldSignature<T> | undefined,
  own: { settled: boolean; value: T | undefined },
  warnings: WarningCollector,
): T | undefined {
  if (held && own.settled && !(own.value && kind.same(own.value, held.value))) {
    reportLate(kind, held, 'The next measure states its own, so it is not converted.', warnings)
  } else if (held?.partway) {
    reportLate(kind, held, 'It is converted at the next measure.', warnings)
  }
  if (held && own.value && kind.same(own.value, held.value)) {
    if (recolors(kind, held.value, own.value)) reportLateColor(held, warnings)
  }
  return held && !own.settled ? held.value : own.value
}

/**
 * The last in time of the signatures a measure stated after its start, held for
 * the next measure where it differs from the one MNX has in force. Each change
 * before it is replaced, and reported. `lates` is in time.
 */
function holdLate<T>(
  kind: SignatureKind<T>,
  lates: readonly LateSignature<T>[],
  inForce: T | undefined,
  end: Fraction,
  context: ReadingContext,
): HeldSignature<T> | undefined {
  const changes: LateSignature<T>[] = []
  let current = inForce
  for (const [index, late] of lates.entries()) {
    if (late.value === undefined || !kind.same(late.value, current)) changes.push(late)
    // The same change written again, as each voice may write it after a
    // <backup>, stands where the earliest of them does.
    else if (
      recolors(kind, late.value, current) &&
      // Two at one point are compared there.
      !lates.slice(0, index).some(({ at }) => compareFractions(at, late.at) === 0)
    ) {
      reportLateColor(context.writtenAt(late.element), context.warnings)
    }
    current = late.value
  }
  const held = ({ at, element }: LateSignature<T>, value: T): HeldSignature<T> => ({
    value,
    partway: compareFractions(at, end) < 0,
    context: context.location,
    element,
  })
  const last = changes.pop()
  for (const replaced of changes) {
    // One MNX cannot carry, such as senza misura, is reported where it is read.
    if (replaced.value === undefined) continue
    reportLate(
      kind,
      held(replaced, replaced.value),
      'A later one in this measure replaces it, so it is not converted.',
      context.warnings,
    )
  }
  if (!last || last.value === undefined || kind.same(last.value, inForce)) return undefined
  return held(last, last.value)
}

/**
 * Reports the staves of a part left in different signatures at one point, or
 * left with one where another has none. What each staff has in force is
 * carried in `inForce`, which these statements update.
 *
 * Taken together rather than block by block: MusicXML writes one <key> or
 * <time> per staff, and a measure may spread them over several <attributes>,
 * so a block stating one staff's is only partial until the others are seen.
 * A block with no number speaks for every staff, and a later statement for a
 * staff replaces the one before it. Every statement is read against the
 * staves the part had where it was made, not the count the measure ends on.
 *
 * Compared against what the staves carry, not against this point alone: a
 * measure restating for one staff what every staff already has leaves them
 * in the same signature, and loses nothing.
 */
function reportAcrossStaves<T>(
  kind: SignatureKind<T>,
  statements: readonly StaffSignature<T>[],
  staves: number,
  inForce: Map<number, T | undefined>,
  context: ReadingContext,
  opening: XmlElement,
): void {
  const stated = new Set<number>()
  // A staff the part gains between the statements here, or after them, is
  // not one they left unstated: it takes the signature the part is in, which
  // is the first staff's, the one every other staff is compared against.
  let had = 0
  const gain = (count: number): void => {
    for (let staff = had + 1; staff <= count; staff += 1) {
      inForce.set(staff, inForce.get(1))
      stated.add(staff)
    }
    had = Math.max(had, count)
  }
  for (const statement of statements) {
    // The staves standing at the first statement are not gained.
    if (had === 0) had = statement.staves
    gain(statement.staves)
    for (let staff = 1; staff <= statement.staves; staff += 1) {
      if (statement.staff === undefined || statement.staff === staff) {
        inForce.set(staff, statement.value)
        stated.add(staff)
      }
    }
  }
  gain(staves)
  // A staff the part drops later in the measure stays in MNX, so it is
  // compared too.
  const count = had
  const values = Array.from({ length: count }, (_unused, index) => inForce.get(index + 1))
  const first = values[0]
  if (
    !values.some((value) =>
      first === undefined ? value !== undefined : !kind.agrees(first, value),
    )
  ) {
    reportStaffSymbols(kind, statements, values, context, opening)
    return
  }
  // Which of them is converted is left to the reports that settle each
  // statement. The one converted is the first MNX can state, not the first
  // stated: a staff written senza misura or in a non-traditional key states
  // one MNX cannot carry, and a later staff's stands instead.
  const disagreement =
    stated.size < count
      ? `A ${kind.element} signature is stated for one staff and not the others, and MNX ` +
        'states one for the whole score.'
      : `The staves of this part are in different ${kind.name}s, and MNX states one ` +
        `${kind.name} for the score.`
  context.report(
    `unrepresentable:per-staff-${kind.element}`,
    `${disagreement} The one converted stands for every staff.`,
    opening,
  )
}

/**
 * Reports staves in one time signature that draw it with different symbols.
 * `values` is what each staff has in force, and the first of `statements` MNX
 * can state is the one converted. A staff given another symbol a second time is
 * a point contradicting itself, which reportSecondAtStart reports.
 */
function reportStaffSymbols<T>(
  kind: SignatureKind<T>,
  statements: readonly StaffSignature<T>[],
  values: readonly (T | undefined)[],
  context: ReadingContext,
  opening: XmlElement,
): void {
  const { drawsAnother } = kind
  const converted = statements.find(({ value }) => value !== undefined)?.value
  if (!drawsAnother || converted === undefined) return
  const differs = (value: T | undefined) => value !== undefined && drawsAnother(converted, value)
  const alike = values.every((value) => value !== undefined && kind.same(value, values[0]))
  if (alike || !values.some(differs)) return
  context.report(
    'unrepresentable:attribute',
    `The staves of this part draw the ${kind.name} with different symbols, and MNX states ` +
      'one for the score. The first stated is the one converted.',
    statements.find(({ value }) => differs(value))?.element ?? opening,
    'symbol',
  )
}

/**
 * Reports what a measure states about one signature where it begins, against
 * the one converted: the staves may leave one of their own unstated or
 * disagree, and what they state may not be what the measure converts, which
 * is the first stated there that MNX can state.
 *
 * The two answer different questions, so both are asked. Staves in different
 * signatures and a point contradicting itself are separate losses, and a
 * measure can hold one, the other, or both.
 */
function settleStated<T>(
  kind: SignatureKind<T>,
  group: StatedAt<T>,
  converted: T | undefined,
  staves: number,
  inForce: Map<number, T | undefined>,
  context: ReadingContext,
): void {
  reportAcrossStaves(kind, group.statements, staves, inForce, context, group.first)
  // Only what the measure opens with is settled against a converted value:
  // one stated after the start is carried to the next measure, and what
  // becomes of it is settled there.
  if (compareFractions(group.at, fraction(0)) !== 0) return
  const restated = restatement(group.statements)
  if (restated) {
    reportSecondAtStart(kind, converted, restated, context)
  }
}

/** Whether a statement of the signature `other` states a color `other` does not. */
function recolors<T>(kind: SignatureKind<T>, value: T, other: T | undefined): boolean {
  const color = kind.color(value)
  return color !== undefined && color !== (other && kind.color(other))
}

/** Reports the color of a key stated after its measure starts, where only the color is lost. */
function reportLateColor(
  { context, element }: { context: ReportContext; element: XmlElement },
  warnings: WarningCollector,
): void {
  warnings.add(
    'unrepresentable:attribute',
    'The key in force is stated again in another color after its measure starts, and MNX ' +
      'states a key only where a measure begins. The color is not converted.',
    context,
    element,
    'color',
  )
}

/**
 * Reports a key drawn in different colors at one point, by two staves or by
 * two statements for one staff. A key written again with no color loses
 * nothing.
 */
function reportKeyColors({ statements }: StatedAt<Key>, context: ReadingContext): void {
  const first = statements.find(({ value }) => value !== undefined)?.value
  const again = restatement(statements)
  const other = statements.find(
    (statement) =>
      statement.value &&
      KEY.agrees(statement.value, first) &&
      statement.value.color !== first?.color &&
      (statement !== again || statement.value.color !== undefined),
  )
  if (!other) return
  context.report(
    'unrepresentable:attribute',
    'This part draws the key in different colors at one point, and MNX states one key ' +
      'for the score. The first key stated is the one converted.',
    other.element,
    'color',
  )
}

/**
 * The last statement at one point, where it says again what an earlier one
 * there already said rather than narrowing it. One speaking for every staff
 * replaces every statement before it, and one naming a staff replaces the
 * statement that named the same staff. A statement naming a staff no earlier
 * one named refines the signature stated for every staff, which is how a
 * part states one and then changes a single staff's.
 */
function restatement<T>(statements: readonly StaffSignature<T>[]): StaffSignature<T> | undefined {
  const named = new Set<number | undefined>()
  let last: StaffSignature<T> | undefined
  for (const statement of statements) {
    last = statement.staff === undefined || named.has(statement.staff) ? statement : undefined
    named.add(statement.staff)
  }
  return last
}

/**
 * The <key> or <time> a block's signature is read from: the first statement
 * MNX can hold, or else the first.
 */
function statingOf<T>(statements: readonly StaffSignature<T>[], first: XmlElement) {
  return statements.find((statement) => statement.value !== undefined)?.element ?? first
}

/**
 * Reports a key or time signature stated again at the start of a measure,
 * differing from the first one stated there, which stands.
 */
function reportSecondAtStart<T>(
  kind: SignatureKind<T>,
  first: T | undefined,
  second: StaffSignature<T>,
  context: ReadingContext,
): void {
  if (first === undefined ? second.value === undefined : kind.same(first, second.value)) return
  context.report(
    `inconsistent:${kind.element}`,
    `Two different ${kind.element} signatures are stated at the start of this measure. ` +
      'The later one is not converted.',
    second.element,
  )
}

/**
 * The time signature in force at each measure of the score: the first part's
 * that states one there, or else the one before. Takes what each part states
 * at each measure. The score's measures merge them by the same rule, so this
 * is the time signature MNX states for the measure.
 */
export function scoreTimesInForce(
  perPart: readonly (readonly (TimeSignature | undefined)[])[],
): (TimeSignature | undefined)[] {
  const longest = Math.max(0, ...perPart.map((times) => times.length))
  let inForce: TimeSignature | undefined
  return Array.from(
    { length: longest },
    (_, index) =>
      (inForce = scoreTime(
        perPart.map((times) => times[index]),
        inForce,
      )),
  )
}

/** The time signature the first part to state one gives the score, or else the one before. */
function scoreTime(
  stated: readonly (TimeSignature | undefined)[],
  before: TimeSignature | undefined,
): TimeSignature | undefined {
  return stated.find((time) => time !== undefined) ?? before
}

/** The time signatures a part has at the start of a measure. */
export interface MeasureTimes extends EarlyRests {
  /** The part's own: stated at the start, or carried from the measure before. */
  inForce: TimeSignature | undefined
  /**
   * The one the part states for the measure, as the reader settles it: stated
   * at the start, or else stated after the start of the measure before where
   * it changes the time signature.
   */
  stated: TimeSignature | undefined
  /**
   * The <attributes> that open the measure although a rest marked as the
   * measure's is written before them. The rest states no <duration> and no time
   * signature was in force, so the time signature they state says how long it lasts.
   */
  opening: ReadonlySet<XmlElement>
}

/** The time signatures of one measure of a part, and what the part carries to the next. */
interface MeasureReading {
  readonly times: MeasureTimes
  readonly next: CarriedTimes
  /** Whether a time signature of the measure stands where it does because of the score's. */
  readonly turnsOnScore: boolean
  /** How far the measure's notes run, without its rests. */
  readonly sounding: Fraction
  /** The <attributes> whose time signature opens the measure. */
  readonly settledBy: XmlElement | undefined
  /**
   * Set where a time signature opens the measure although a rest is written
   * before it: how long it lets the measure be, and the reading where it does
   * not open the measure.
   */
  readonly otherwise?: { within: Fraction; reading: MeasureReading }
}

/** The time signatures a part carries from one measure to the next. */
interface CarriedTimes {
  readonly inForce: TimeSignature | undefined
  /** The last one the part states, which an unmetered statement does not clear. */
  readonly converted: TimeSignature | undefined
  /** One stated after the start of the measure before, which opens this one. */
  readonly held: TimeSignature | undefined
  readonly divisions: Fraction
}

/**
 * The time signatures each measure of each part opens with, read ahead of the
 * parts: a statement at the start can follow notes written before a
 * <backup>, and those are measured against it, and a part that states none
 * of its own runs to the barline the other parts state, and those may be read
 * after it. The first statement at the start stands, and the last one in time
 * after it opens the next measure.
 */
export function timesInForce(parts: readonly XmlElement[]): MeasureTimes[][] {
  return peeking(() => {
    const readings = parts.map((part) => {
      const carried: CarriedTimes = {
        inForce: undefined,
        converted: undefined,
        held: undefined,
        divisions: ASSUMED_DIVISIONS,
      }
      const times: MeasureTimes[] = []
      return { measures: children(part, 'measure'), carried, times }
    })
    const longest = Math.max(0, ...readings.map(({ measures }) => measures.length))
    let inScore: TimeSignature | undefined
    for (let index = 0; index < longest; index += 1) {
      // The parts are read side by side, because where a part places its time
      // signature can turn on the one the others state for the same measure.
      const reached = readings.flatMap((reading) =>
        reading.measures.slice(index, index + 1).map((measure) => ({
          reading,
          measure,
          alone: readMeasureTimes(measure, reading.carried, undefined),
        })),
      )
      const others = scoreTime(
        reached.map(({ alone }) => (alone.turnsOnScore ? undefined : alone.times.stated)),
        inScore,
      )
      const settled = reached.map(({ reading, measure, alone }) => ({
        reading,
        found: alone.turnsOnScore ? readMeasureTimes(measure, reading.carried, others) : alone,
      }))
      for (const { reading, found } of settled) {
        const { otherwise } = found
        const isOverrun =
          otherwise &&
          settled.some(({ found: other }) => compareFractions(other.sounding, otherwise.within) > 0)
        const { times, next } = isOverrun ? otherwise.reading : found
        reading.times.push(times)
        reading.carried = next
      }
      inScore = scoreTime(
        reached.map(({ reading }) => reading.times[index]?.stated),
        inScore,
      )
    }
    return readings.map(({ times }) => times)
  })
}

// What a measure states once at its start.
const STATED_ONCE = ['key', 'clef', 'transpose', 'staff-details'] as const

/** Whether two groups of <attributes> state one thing, which would be two at one point. */
function stateSame(some: Iterable<XmlElement>, others: Iterable<XmlElement>): boolean {
  const states = (blocks: Iterable<XmlElement>, name: string) =>
    [...blocks].some((block) => child(block, name) !== undefined)
  return STATED_ONCE.some((name) => states(some, name) && states(others, name))
}

/**
 * Whether an <attributes> states a key or a transposition, which the notes of the
 * whole measure follow. A clef alone can stand at the end of the measure.
 */
function statesKeyOrTransposition(block: XmlElement): boolean {
  return child(block, 'key') !== undefined || child(block, 'transpose') !== undefined
}

/**
 * Whether an <attributes> states again, for a staff, what an earlier one states. A
 * statement that names no staff is for every staff.
 */
function restates(block: XmlElement, earlier: readonly XmlElement[]): boolean {
  const staffOf = (statement: XmlElement) => attribute(statement, 'number')
  return STATED_ONCE.some((name) => {
    const staves = earlier.flatMap((one) => children(one, name)).map(staffOf)
    return children(block, name)
      .map(staffOf)
      .some((staff) => staves.some((other) => !staff || !other || staff === other))
  })
}

/** A time signature written after a rest that no time signature measures. */
interface TimeAfterRest {
  /** The <attributes> stating it. */
  readonly block: XmlElement
  readonly time: TimeSignature
  /** The <attributes> between the rest and the time signature, and its own. */
  readonly beside: ReadonlySet<XmlElement>
  /** The <attributes> after it that open the measure with it. */
  readonly following: ReadonlySet<XmlElement>
  readonly earlyRests: ReadonlySet<XmlElement>
}

/**
 * Reads one measure of a part. `inScore` is the time signature the other parts
 * state. `opened` is given where the measure is walked a second time, with the time
 * signature its first walk found after a rest that nothing measured.
 */
function readMeasureTimes(
  measure: XmlElement,
  carried: CarriedTimes,
  inScore: TimeSignature | undefined,
  opened?: TimeAfterRest,
): MeasureReading {
  let { inForce } = carried
  let opens = opened?.time ?? inForce
  // The <attributes> whose time signature opens the measure.
  let settledBy: XmlElement | undefined
  let atStart: TimeSignature | undefined
  let lastLate: { time: TimeSignature | undefined; at: Fraction } | undefined
  let measuredByScore = false
  let turnsOnScore = false
  // The <attributes> after the rest, up to the last with a time signature, which
  // opens the measure and takes them with it.
  const beside = new Set<XmlElement>()
  const beforeTime: XmlElement[] = []
  const beforeRest: XmlElement[] = []
  // The <attributes> after that time signature that open the measure with it. A
  // note, a move of the cursor, a barline or a change of what the measure opens
  // with ends them. What follows stands where it is written.
  const following = new Set<XmlElement>()
  let followsTime = false
  const earlyRests = new Set(opened?.earlyRests)
  let afterRest: TimeAfterRest | undefined
  let sounding = fraction(0)
  let restsUnmeasured = false
  let moved = false
  // A rest marked as the measure's lasts the time signature in force where
  // it is reached, since its length is what places a later statement. A part
  // that states none, or states it is unmetered, takes the score's.
  const measureLasts = (rest: XmlElement, written: NoteValue | undefined) => {
    measuredByScore ||= opens === undefined
    const saysLength = written && compareFractions(lengthOf(written), fraction(1)) !== 0
    if (opens === undefined && !lastLate && !saysLength) earlyRests.add(rest)
    const measured = opens ?? inScore
    restsUnmeasured ||= measured === undefined && earlyRests.has(rest)
    return measured && lengthOfTime(measured)
  }
  const reach = (found: XmlElement, at: Fraction, to: Fraction) => {
    const isAtStart = compareFractions(at, fraction(0)) <= 0
    if (isAtStart && earlyRests.has(found)) {
      // What follows the rest stands after it alone, whatever another voice
      // wrote before it.
      beforeTime.length = 0
      moved = false
    } else if (compareFractions(at, to) !== 0) {
      beforeTime.length = 0
      moved = true
    }
    if (found.name === 'note' && !child(found, 'rest') && compareFractions(to, sounding) > 0) {
      sounding = to
    }
    if (['note', 'backup', 'forward', 'barline'].includes(found.name)) followsTime = false
    if (found.name !== 'attributes') return
    if (!restsUnmeasured) beforeRest.push(found)
    else if (!moved) beforeTime.push(found)
    if (!child(found, 'time')) {
      followsTime &&= !restates(found, [...beforeRest, ...beside, ...following])
      if (followsTime && statesKeyOrTransposition(found)) following.add(found)
      return
    }
    turnsOnScore ||= measuredByScore
    for (const block of beforeTime.splice(0)) beside.add(block)
    const time = unlessRefused(() => firstTimeStated(found))
    if (time && restsUnmeasured && !settledBy && !lastLate) {
      afterRest = { block: found, time, beside, following, earlyRests }
      followsTime = beside.has(found)
    }
    if (!isAtStart && !opened?.beside.has(found)) {
      // The last in time, which another voice can write before this one.
      if (lastLate && compareFractions(at, lastLate.at) < 0) return
      lastLate = { time, at }
      inForce = time
      return
    }
    if (!settledBy) {
      settledBy = found
      atStart = time
      opens = time
      if (!lastLate) inForce = time
    }
  }
  const divisions = walkMeasure(measure, carried.divisions, measureLasts, earlyRests, reach)
  const stated = settledBy ? atStart : carried.held
  const converted = stated ?? carried.converted
  const changed = lastLate?.time
  const held = changed && !TIME.same(changed, converted) ? changed : undefined
  const reading: MeasureReading = {
    times: {
      inForce: opens,
      stated,
      opening: new Set(opened && [...opened.beside, ...opened.following]),
      earlyRests,
    },
    next: { inForce, converted, held, divisions },
    turnsOnScore,
    sounding,
    settledBy,
  }
  if (!afterRest || stateSame(beforeRest, afterRest.beside)) return reading
  // The rest lasts the measure once a time signature opens it, which moves the
  // cursor for whatever follows.
  const { block, time } = afterRest
  const again = { ...readMeasureTimes(measure, carried, inScore, afterRest), turnsOnScore }
  // Where it does not open the measure, a drawn rest lasts its value, and one
  // that states none lasts the measure.
  if (again.settledBy !== block) return settledBy === block ? again : reading
  return { ...again, otherwise: { within: lengthOfTime(time), reading } }
}

/** A measure as far as its key goes. */
type Keyed = Pick<ReadGlobalMeasure, 'key'>

/** The instruments of a part, as far as its keys go. */
export interface KeyedInstruments {
  readonly transpositions: readonly (Transposition | undefined)[]
  /** The instrument that plays a measure, as its place in `transpositions`. */
  readonly at: (measure: number) => number
  /** The instruments the part changes to after the start of a measure, in time. */
  readonly within: (measure: number) => readonly { instrument: number; position: Fraction }[]
  /** The keys a measure writes after its start or after grace notes there. */
  readonly lateKeysIn: (measure: number) => readonly LateSignature<Key>[]
}

/** The instruments that play each of a run of measures. */
interface StretchInstruments extends Pick<KeyedInstruments, 'transpositions' | 'at'> {
  /** Whether a measure writes a key after its start, for the next measure. */
  readonly statesLateKeyIn: (measure: number) => boolean
}

/**
 * The key a part sounds in from each measure where it changes transposition
 * and states no key. The source keeps the signature the part wrote before, which
 * sounds another key on the new instrument.
 */
function keptKeys(
  found: readonly Keyed[],
  { transpositions, at, statesLateKeyIn }: StretchInstruments,
): (Key | undefined)[] {
  let written: number | undefined
  let sounding: Key | undefined
  return found.map((measure, index) => {
    const transposition = transpositions[at(index)]
    sounding = measure.key ?? sounding
    // A new signature for the same key can stand at the end of the measure
    // before the change.
    if (sounding && (measure.key || statesLateKeyIn(index - 1))) {
      written = writtenFifths(sounding.fifths, transposition)
      return undefined
    }
    const before = transpositions[at(Math.max(index - 1, 0))]
    if (written === undefined || sameTransposition(before, transposition)) return undefined
    return { fifths: transposition ? concertFifths(written, transposition) : written }
  })
}

interface KeyPair {
  /** The fifths the score sounds in. */
  score: number
  /** The fifths this part sounds in: the key it writes, transposition applied. */
  part: number
}

/**
 * The key the score is in and the key a part states, at every measure the
 * part writes, or nothing at a measure where neither states one and where
 * either side is still silent.
 *
 * What each side has in force, not just what it states: a key stands until
 * the next one, so a part that says nothing in the measure where the score
 * changes key is disagreeing all the same. Held only where one side states a
 * key there, so a disagreement is reported once where it starts rather than
 * once per measure it spans, and only where an earlier part has the measure,
 * since past that the key in force is this part's own.
 *
 * A key the part keeps through a change of instrument is compared too. Where
 * no earlier part states a key, it is held against the last one this part
 * states, which is the score's.
 */
function keysInForce(
  target: readonly Keyed[],
  found: readonly Keyed[],
  kept: readonly (Key | undefined)[],
): (KeyPair | undefined)[] {
  let inScore: Key | undefined
  let inPart: Key | undefined
  let own: Key | undefined
  return found.map((measure, index) => {
    const existing = target[index]
    const keeps = kept[index]
    own = measure.key ?? own
    inScore = existing?.key ?? inScore
    inPart = measure.key ?? keeps ?? inPart
    if (keeps) return { score: (inScore ?? own ?? keeps).fifths, part: keeps.fifths }
    if (!existing || !(existing.key ?? measure.key) || !inScore || !inPart) return undefined
    return { score: inScore.fifths, part: inPart.fifths }
  })
}

/**
 * How a part's time signature differs from the score's, at every measure the
 * part writes. Compared as the key is: by what each side has in force, only
 * where one side states a time signature, and only where an earlier part has
 * the measure.
 */
export function timeDifferences(
  target: readonly ReadGlobalMeasure[],
  found: readonly ReadGlobalMeasure[],
): (TimeDifference | undefined)[] {
  let inScore: TimeSignature | undefined
  let inPart: TimeSignature | undefined
  return found.map((measure, index) => {
    const existing = target[index]
    inScore = existing?.time ?? inScore
    inPart = measure.time ?? inPart
    if (!existing || !(existing.time ?? measure.time) || !inScore || !inPart) return undefined
    if (!sameMeter(inScore, inPart)) return 'meter'
    // A part that hides its time signature draws no symbol.
    return inPart.hidden || inScore.display === inPart.display ? undefined : 'symbol'
  })
}

/**
 * Settles the keys of every part, and the key the score is in at each
 * measure.
 *
 * A part that writes the concert key states the score's key in the spelling
 * the score is in. A transposing part can write the enharmonic signature,
 * which reads back twelve fifths away. Settled first, it would put that
 * spelling on the score and set every concert part against it. So the
 * concert parts are settled first, in the order the source writes them, then
 * the parts that change between concert pitch and another, and the
 * transposing parts after them. A part that strikes a kit comes last: its key
 * says nothing about pitch. Within each, the first stated wins.
 */
export function settleKeysAcrossParts(
  parts: readonly {
    globals: readonly Keyed[]
    instruments: KeyedInstruments
    strikesKit: boolean
  }[],
): { parts: KeysAcrossParts[]; keys: (Key | undefined)[] } {
  const score: Keyed[] = []
  const settled: KeysAcrossParts[] = []
  const rank = (index: number): number => {
    const part = parts[index]
    if (part?.strikesKit) return 3
    const transposing = part?.instruments.transpositions.map((one) => writtenFifths(0, one) !== 0)
    if (!transposing?.includes(true)) return 0
    return transposing.includes(false) ? 1 : 2
  }
  const order = [...parts.keys()].sort((a, b) => rank(a) - rank(b))
  for (const index of order) {
    const { globals, instruments } = parts[index] as (typeof parts)[number]
    const { contributed, ...keys } = settlePartKeys(score, globals, instruments)
    contributed.forEach((key, at) => {
      score[at] = { key: score[at]?.key ?? key }
    })
    settled[index] = keys
  }
  return { parts: settled, keys: score.map((measure) => measure.key) }
}

/** The pair at the measure nearest `index` that has one, the earlier where two are as near. */
function nearestPair(pairs: readonly (KeyPair | undefined)[], index: number): KeyPair | undefined {
  for (let distance = 1; distance < pairs.length; distance++) {
    const found = pairs[index - distance] ?? pairs[index + distance]
    if (found) return found
  }
  return undefined
}

/**
 * Settles a part's keys against the score's, as the parts before it set them
 * in `target`. An instrument the part changes to inside a measure is held
 * against the score as a measure of its own, which states no key.
 */
function settlePartKeys(
  target: readonly Keyed[],
  found: readonly Keyed[],
  instruments: KeyedInstruments,
): KeysAcrossParts & { contributed: (Key | undefined)[] } {
  const stretches = found.flatMap((_, measure) =>
    [
      { instrument: instruments.at(measure), position: fraction(0) },
      ...instruments.within(measure),
    ].map((played, place) => ({ ...played, measure, opens: place === 0 })),
  )
  const spread = (measures: readonly Keyed[]): Keyed[] =>
    stretches
      .filter(({ measure }) => measure < measures.length)
      .map(({ measure, opens }) => (opens ? (measures[measure] as Keyed) : { key: undefined }))
  const stretch = (index: number) => stretches[index] as (typeof stretches)[number]
  // A key at the point where the next instrument enters is for that instrument.
  const statesKeyAfter = (index: number): boolean => {
    const { measure, position } = stretch(index)
    const next = stretches[index + 1]
    // Only grace notes can stand between two instruments at one point.
    const entersAfterGraceNotes =
      next?.measure === measure && compareFractions(next.position, position) === 0
    const within = instruments
      .lateKeysIn(measure)
      .filter(
        ({ at }) =>
          (next?.measure !== measure || compareFractions(at, next.position) <= 0) &&
          (compareFractions(at, position) > 0 || entersAfterGraceNotes),
      )
    return within.at(-1)?.value !== undefined
  }
  const { contributed, keyDisagreesAt, ...settled } = settleStretchKeys(
    spread(target),
    spread(found),
    {
      transpositions: instruments.transpositions,
      at: (index) => stretch(index).instrument,
      statesLateKeyIn: statesKeyAfter,
    },
  )
  const disagreeing = new Set(
    stretches.flatMap(({ measure }, index) => (keyDisagreesAt(index) ? [measure] : [])),
  )
  return {
    ...settled,
    keyDisagreesAt: (measure) => disagreeing.has(measure),
    contributed: contributed.filter((_, index) => stretch(index).opens),
  }
}

/** The same, for measures each played on one instrument. */
function settleStretchKeys(
  target: readonly Keyed[],
  found: readonly Keyed[],
  instruments: StretchInstruments,
): KeysAcrossParts & { contributed: (Key | undefined)[] } {
  // A transposing part writing the enharmonic signature reads back as a key
  // twelve fifths from the rest of the score's, which is the same key spelled
  // the other way rather than a different one. MNX states where such a part
  // flips, so the keys are settled first and only what the flip point does
  // not account for is reported.
  const keys = keysInForce(target, found, keptKeys(found, instruments))
  const flips = instruments.transpositions.map((transposition, place) =>
    keyFifthsFlipAt(
      keys.flatMap((pair, index) => (pair && instruments.at(index) === place ? [pair] : [])),
      transposition,
    ),
  )
  const transpositionAt = (index: number) => instruments.transpositions[instruments.at(index)]
  const flipAt = (index: number) => flips[instruments.at(index)]

  // What the score is in, for each key this part reads back, taken from the
  // measures where both sides state one. The first reading settled for a
  // signature is the one it keeps, as the first stated wins throughout here.
  // Each instrument writes its own signatures.
  const spellings = instruments.transpositions.map(() => new Map<number, number>())
  keys.forEach((pair, index) => {
    const read = spellings[instruments.at(index)]
    if (pair && read && !read.has(pair.part)) read.set(pair.part, pair.score)
  })

  // A flipped signature reads back as the score's key in the other spelling,
  // so what such a measure contributes to the score is the score's own. The
  // part states it in the spelling it writes, and the point above brings that
  // back, while a measure no earlier part stated a key at would otherwise put
  // the flipped spelling on the whole score and re-spell every other part.
  //
  // A measure the score states no key at yet has no pair to compare, so the
  // flip is settled by the signature the part writes rather than by how far
  // the merge has reached: the reading another measure of this part settled
  // for the same signature is the one contributed here. A signature no
  // measure settles has two readings twelve fifths apart where both write it
  // back through the flip. The one nearer the score's key at the nearest
  // measure that settles one is taken, so the spelling follows the music
  // around it. As near either way, or where only one writes the signature
  // back, it is read as it stands.
  //
  // A part with no point to state that writes the score's key in the other
  // spelling is reported as a disagreement. Where an earlier part has the
  // measure and the score's key is in force, that spelling is still the
  // score's key, so it does not re-spell the parts that stated it first.
  const settled = (index: number, fifths: number): number | undefined => {
    if (flipAt(index) !== undefined) {
      const read = spellings[instruments.at(index)]?.get(fifths)
      return keys[index]?.score ?? read ?? nearestReading(index, fifths)
    }
    return target[index] ? keys[index]?.score : undefined
  }
  const nearestReading = (index: number, fifths: number): number => {
    const near = nearestPair(keys, index)
    const transposition = transpositionAt(index)
    const written = writtenFifths(fifths, transposition)
    const other = [fifths - 12, fifths + 12].find(
      (reading) => writtenFifthsWithFlip(reading, transposition, flipAt(index)) === written,
    )
    if (near === undefined || other === undefined) return fifths
    return Math.abs(other - near.score) < Math.abs(fifths - near.score) ? other : fifths
  }
  const contributed = found.map((measure, index) => {
    if (!measure.key) return measure.key
    const inScore = settled(index, measure.key.fifths)
    if (inScore === undefined || Math.abs(inScore - measure.key.fifths) !== 12) {
      return measure.key
    }
    return { ...measure.key, fifths: inScore }
  })

  // Where no pair settles a measure, the reading contributed has to write the
  // part's own signature back through the flip, or the part is drawn in
  // another key.
  const keyDisagreesAt = (index: number): boolean => {
    const pair = keys[index]
    const transposition = transpositionAt(index)
    if (pair !== undefined) {
      return (
        writtenFifthsWithFlip(pair.score, transposition, flipAt(index)) !==
        writtenFifths(pair.part, transposition)
      )
    }
    const stated = found[index]?.key
    if (flipAt(index) === undefined || stated === undefined) return false
    const read = contributed[index] ?? stated
    return (
      writtenFifthsWithFlip(read.fifths, transposition, flipAt(index)) !==
      writtenFifths(stated.fifths, transposition)
    )
  }
  return { flips, contributed, keyDisagreesAt }
}
