// A tuplet is written in values longer than it sounds: three eighths played
// in the time of two. MusicXML states one twice, as a <time-modification>
// ratio on every note and as a <tuplet> bracket around them; MNX states it
// once, as an item holding the notes and carrying the ratio.
//
// The reader follows the source's ratios as it goes, so a note's played time
// is known while the measure is being read. What a bracket writes is not: it
// depends on what the bracket turns out to hold, on the frame the brackets
// around it end up writing in, and on the silence after it. So a bracket
// records what the read saw and is settled once the measure is whole.

import {
  addFractions,
  compareFractions,
  commonMeasure,
  divideFractions,
  fraction,
  isZero,
  multiplyFractions,
  subtractFractions,
} from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import { lengthOf, noteValueOf } from '../shared/duration.js'
import type { XmlElement } from '../../xml/parse.js'
import type {
  NoteValue,
  NoteValueQuantity,
  SequenceItem,
  Space,
  TupletDisplay,
} from '../../model/score.js'
import type { ReadSpace, ReadTuplet } from '../shared/unfinished.js'
import type { ReadingContext } from '../shared/readingContext.js'

/**
 * A tuplet stop the measure that meets it does not close anything with: the
 * bracket it names was closed at the barline of an earlier measure, because
 * MNX states a tuplet inside one measure's sequence.
 */
export interface CarriedTupletStop {
  readonly voice: string | undefined
  readonly number: string
}

/** What a measure leaves open at its barline for the next measure to meet. */
export interface CarriedOverBarline {
  /**
   * The <tuplet> stops still to be met: a bracket the reader closed at a
   * barline, because MNX states a tuplet inside one measure, leaves the stop
   * the source wrote in a later measure with nothing to close.
   */
  readonly tupletStops: readonly CarriedTupletStop[]
  /**
   * The voices whose two-note tremolo the measure left open at its barline. The
   * note that stops it, where the voice's next note does, is converted as one
   * already reported.
   */
  readonly tremolos: readonly (string | undefined)[]
}

/** What the source draws of a tuplet, read from its start bracket. */
export interface TupletDisplaySettings {
  bracket?: 'yes' | 'no'
  showNumber?: TupletDisplay
  showValue?: TupletDisplay
  placement?: 'above' | 'below'
}

/** One tuplet start read from a note: how it is drawn, the ratio its start
 * marker states of its own, when it states one, and the number the marker
 * gives it, which its stop restates. */
export interface TupletStart {
  display: TupletDisplaySettings
  stated: { inner: NoteValueQuantity; outer: NoteValueQuantity } | undefined
  number: string
  /** The <tuplet> start marker. */
  element: XmlElement
}

/**
 * A skip filled inside a bracket. Its written length is the converter's
 * reading of the measure time it stands for, taken at the ratios open when it
 * was filled, so it moves with the frame the bracket ends up with.
 */
export interface OpenSkip {
  space: ReadSpace
  /** The measure time it stands for, which the frame does not change. */
  spent: Fraction
}

/** The space a tuplet is played in, against what is written in it. */
export function ratioOf(inner: NoteValueQuantity, outer: NoteValueQuantity): Fraction {
  const written = multiplyFractions(fraction(inner.multiple), lengthOf(inner.value))
  const played = multiplyFractions(fraction(outer.multiple), lengthOf(outer.value))
  return divideFractions(played, written)
}

/**
 * States a tuplet as what it turned out to hold against the time it turned
 * out to take: three eighths written where two were played is three in the
 * time of two, and two eighths that played as written are two in the time of
 * two, which is a bracket drawn over what it holds and changing nothing.
 *
 * Both sides are counted in one value, the largest that counts each of them
 * whole. A bracket over a quarter and an eighth is three eighths, not one and
 * a half quarters.
 *
 * Left alone where no note value is that long. A note value lasts a power of
 * two of a whole note, dots included, so a quarter sounding a sixth of one is
 * a ratio no pair of them states, which the caller reports.
 *
 * `drawn` is the value the bracket was written with, which the counting unit
 * keeps where it can.
 */
export function scaleToContent(
  tuplet: ReadTuplet,
  drawn: NoteValue,
  held: Fraction,
  sounded: Fraction,
): void {
  const unit = countingUnit(drawn, held, sounded)
  const value = noteValueOf(unit)
  if (!value) return

  // Both divide exactly: the unit counts each of them whole.
  tuplet.inner = { value, multiple: divideFractions(held, unit).num }
  tuplet.outer = { value, multiple: divideFractions(sounded, unit).num }
}

/**
 * The value both sides are counted in: the one the bracket opened with where
 * that counts them both whole, else the same halved, and failing that the
 * largest value that counts them both.
 *
 * The value the bracket opened with comes first so that what the source wrote
 * stands where it can: six in the time of four is not three in the time of
 * two, because the source drew six notes. Halving reaches a 1024th from a
 * quarter in eight steps, which is as far down as a bracket is drawn, and it
 * keeps the dots the opening value has. The largest common value is what
 * catches the rest, a dotted opening value over undotted content among them.
 */
function countingUnit(stated: NoteValue, held: Fraction, sounded: Fraction): Fraction {
  let length = lengthOf(stated)
  for (let halved = 0; halved <= 8; halved += 1) {
    if (noteValueOf(length) && countsBoth(length, held, sounded)) return length
    length = multiplyFractions(length, fraction(1, 2))
  }
  return commonMeasure(held, sounded)
}

/** Whether one value counts each of two lengths a whole number of times. */
function countsBoth(unit: Fraction, held: Fraction, sounded: Fraction): boolean {
  return countsOnce(divideFractions(held, unit)) && countsOnce(divideFractions(sounded, unit))
}

/** Whether a count is one MNX states: a whole number, and at least one. */
function countsOnce(count: Fraction): boolean {
  return count.den === 1 && count.num >= 1
}

/**
 * Whether a pair of note values states what a bracket holds against the time
 * it takes. False where the counting unit is no written value, which is what
 * leaves a bracket unstatable: a quarter sounding a sixth of a whole note is
 * one quarter in the time of two thirds of a quarter, and no note value is
 * two thirds of one.
 */
export function statesRatio(drawn: NoteValue, held: Fraction, sounded: Fraction): boolean {
  return noteValueOf(countingUnit(drawn, held, sounded)) !== undefined
}

/**
 * How long a run of items lasts in the sequence holding them: a measure's
 * sequence, or a tuplet's content before its ratio scales it.
 */
export function writtenLengthOf(items: readonly SequenceItem[]): Fraction {
  let total = fraction(0)
  for (const item of items) {
    // A grace group takes none of the measure's time, so it adds nothing.
    if (item.kind === 'event') total = addFractions(total, lengthOf(item.value))
    if (item.kind === 'space') total = addFractions(total, item.duration)
    if (item.kind === 'tuplet' || item.kind === 'multiNoteTremolo') {
      // A nested tuplet stands in its parent for the space it is played in,
      // and a tremolo for the time its pair occupies.
      total = addFractions(
        total,
        multiplyFractions(fraction(item.outer.multiple), lengthOf(item.outer.value)),
      )
    }
  }
  return total
}

/**
 * How long a run of items lasts where the tuplets in it are not settled yet.
 * A closed tuplet lasts what it holds, scaled by its ratio. That is not what
 * the ratio states where the tuplet holds more or less than the ratio counts.
 */
export function unsettledLengthOf(items: readonly SequenceItem[]): Fraction {
  return items
    .map((item) =>
      item.kind === 'tuplet'
        ? multiplyFractions(unsettledLengthOf(item.content), ratioOf(item.inner, item.outer))
        : writtenLengthOf([item]),
    )
    .reduce(addFractions, fraction(0))
}

interface TupletLevel {
  inner: NoteValueQuantity
  outer: NoteValueQuantity
  display: TupletDisplaySettings
  number: string
  /** The <tuplet> start marker that opens the level. */
  element: XmlElement
}

/**
 * The ratio each tuplet level opening on one note states, outermost first.
 *
 * A note's <time-modification> is cumulative: inside nested tuplets it states
 * the combined ratio of every level. Where every share is known (each start
 * marker states its ratio, or all but one do and the last takes what
 * remains), the markers are used, provided they multiply out to what the
 * <time-modification> requires. Otherwise each level is recovered by
 * division: the outermost open level keeps the cumulative ratio as the source
 * writes it, and each further level divides out what is already open. That
 * division cannot split the cumulative ratio between two levels opening on
 * the same note, which is what the markers are for.
 *
 * The notes' durations follow the <time-modification>, so it governs timing.
 * Markers whose stated ratios do not multiply out to it disagree with the
 * notes; the division is kept, and the first marker stating a ratio is handed
 * back as `disagreeing` for the caller to report.
 */
export function tupletLevels(
  openRatios: readonly Fraction[],
  inner: NoteValueQuantity,
  outer: NoteValueQuantity,
  starts: readonly TupletStart[],
): { levels: TupletLevel[]; disagreeing: XmlElement | undefined } {
  const enclosing = openRatios.reduce(multiplyFractions, fraction(1))
  const cumulative = ratioOf(inner, outer)
  // What the levels opening on this note must multiply to, together.
  const required = divideFractions(cumulative, enclosing)

  const known = starts.flatMap((start) =>
    start.stated
      ? [{ ...start.stated, display: start.display, number: start.number, element: start.element }]
      : [],
  )
  const [stating] = known
  if (stating) {
    const holes = starts.length - known.length
    const product = known
      .map((level) => ratioOf(level.inner, level.outer))
      .reduce(multiplyFractions, fraction(1))

    if (holes === 0 && compareFractions(product, required) === 0) {
      return { levels: known, disagreeing: undefined }
    }
    if (holes === 1) {
      const rest = divideFractions(required, product)
      const levels = starts.map((start) => ({
        ...(start.stated ?? {
          inner: { value: inner.value, multiple: rest.den },
          outer: { value: outer.value, multiple: rest.num },
        }),
        display: start.display,
        number: start.number,
        element: start.element,
      }))
      return { levels, disagreeing: undefined }
    }
  }

  const levels: TupletLevel[] = []
  let open = enclosing
  let depth = openRatios.length
  for (const start of starts) {
    const { display, number, element } = start
    let level: TupletLevel = { inner, outer, display, number, element }
    if (depth > 0) {
      const perLevel = divideFractions(cumulative, open)
      level = {
        inner: { value: inner.value, multiple: perLevel.den },
        outer: { value: outer.value, multiple: perLevel.num },
        display,
        number,
        element,
      }
    }
    levels.push(level)
    open = multiplyFractions(open, ratioOf(level.inner, level.outer))
    depth += 1
  }
  return { levels, disagreeing: stating?.element }
}

/** Whether two <time-modification> readings state the same counts. */
export function sameCounts(
  a: { inner: NoteValueQuantity; outer: NoteValueQuantity },
  b: { inner: NoteValueQuantity; outer: NoteValueQuantity },
): boolean {
  return a.inner.multiple === b.inner.multiple && a.outer.multiple === b.outer.multiple
}

/** How long a count of one note value lasts, for example three eighths. */
export function quantityLength(quantity: NoteValueQuantity): Fraction {
  return multiplyFractions(fraction(quantity.multiple), lengthOf(quantity.value))
}

/** A tuplet that starts on the same note as others, as its nesting is read. */
export interface StartedTogether {
  readonly number: string
  /** The written length its ratio counts, for example three eighths. */
  readonly counts: Fraction
}

/** Tuplets that start on one note: the innermost, and those around it, outermost first. */
export interface TogetherNested<T extends StartedTogether> {
  readonly around: readonly T[]
  readonly innermost: T
}

/**
 * How the tuplets that start on one note nest, once a note states stops of the
 * numbers in `stopping`. MusicXML does not constrain which start
 * marker on a note is written first, so the order they open in says nothing
 * about which is inside. They hold the same notes, `held` in written length,
 * so the one that stops first is the inner one. The stop numbers can be the
 * mistake instead, so the order changes only where the notes fill the last
 * stopping one written. The measure builder and the walk ahead of it both ask
 * here.
 */
export function nestedByStops<T extends StartedTogether>(
  { around, innermost }: TogetherNested<T>,
  stopping: ReadonlySet<string>,
  held: Fraction,
): TogetherNested<T> {
  const together = [...around, innermost]
  const stops = together.filter(({ number }) => stopping.has(number))
  const inner = stops.at(-1) ?? innermost
  if (compareFractions(held, inner.counts) < 0) return { around, innermost }
  const others = together.filter(({ number }) => !stopping.has(number))
  return { around: [...others, ...stops].filter((one) => one !== inner), innermost: inner }
}

/**
 * The tuplets whose start marker opened nothing in a voice, by number. The
 * stop matching one is dropped with it, rather than closing the tuplet around
 * it. The measure builder and the walk ahead of it both ask here.
 */
export class DroppedStarts {
  readonly #numbers: string[] = []

  drop(number: string): void {
    this.#numbers.push(number)
  }

  /**
   * Whether a stop under this number matches a start dropped under it,
   * consuming the record where it does, so a second stop stating the number
   * closes an open bracket as any other stop does. A bracket the source drew
   * under the number and still open, one of `drawn`, is what the stop closes
   * instead: the source numbers every tuplet 1 unless it nests them, so a
   * dropped start and an open bracket often share a number.
   */
  takes(number: string, drawn: readonly { readonly number: string }[]): boolean {
    if (drawn.some((open) => open.number === number)) return false
    const at = this.#numbers.lastIndexOf(number)
    if (at < 0) return false
    this.#numbers.splice(at, 1)
    return true
  }
}

/**
 * A bracket the read has closed, and what the read saw of it.
 *
 * What the bracket writes is settled once the measure is whole, so every
 * field is a fact the read observed, and nothing derived is stored.
 */
export interface TupletClaim {
  tuplet: ReadTuplet
  /** The list it stands in, for taking it out where it cannot be drawn. */
  within: SequenceItem[]
  /** The ratio the source stated for it, where it stated one. */
  stated: { inner: NoteValueQuantity; outer: NoteValueQuantity } | undefined
  /** True where the ratio was read off the bracket's first note. */
  derived: boolean
  /** True where the source stated the ratio and drew no bracket. */
  unbracketed: boolean
  /** True where the barline closed it rather than a stop the source wrote. */
  cut: boolean
  /** Where this voice's content ran to when the bracket opened. */
  openEnd: Fraction
  /** The measure time it took. */
  spent: Fraction
  /**
   * How much of its written value a note beside it lasts, at its close: the
   * ratios of the brackets still open around it, multiplied. It says what the
   * bracket's own outer comes to where those brackets keep their ratios.
   */
  frame: Fraction
  /** The brackets that closed inside it. */
  children: TupletClaim[]
  /** The skips filled directly inside it. */
  skips: OpenSkip[]
  /** The <tuplet> stop that closed it, or else the element it opened on. */
  element: XmlElement
}

/** The shape of the measure a bracket is settled against. */
export interface MeasureExtent {
  /**
   * The barline the beats line up with: the one the measure begins on, or, in
   * a pickup, the one it ends on, where its cursor stops.
   */
  beatsFrom: Fraction
  /**
   * How far the silence a bracket may take reaches: the part's time
   * signature, or its cursor where that runs further, up to the score's time
   * signature. A pickup runs to its cursor alone, having no silence past its
   * own end, and also stops at the score's time signature.
   */
  bound: Fraction
  /**
   * How far the measure may be written: the score's time signature, unset
   * until a part states one.
   */
  written: Fraction | undefined
}

/**
 * What stands straight after a bracket that the bracket can take in: the
 * notes of a run the ratio alone opened, or a rest the source drew as one of
 * the tuplet's own notes and left outside the bracket.
 */
interface Adoptable {
  /** The run the notes come from, unset where the rest is the voice's own. */
  run: TupletClaim | undefined
  notes: { item: SequenceItem; time: Fraction }[]
}

/** No silence, for a bracket something of the voice's stands after. */
const NO_SILENCE = { time: fraction(0), span: 0 }

/** A voice's own item list and where it runs to, for a claim to reach into. */
export interface VoiceTail {
  content: SequenceItem[]
  end: Fraction
  measure: MeasureExtent
  /** How much of the measure each event this voice holds takes. */
  spent: ReadonlyMap<SequenceItem, Fraction>
}

/**
 * Settles every bracket of one voice, the measure being whole, and hands
 * back where the voice runs to: a bracket completed by the measure's tail
 * carries the voice that much further.
 *
 * A bracket standing directly in the voice's own list is the one the silence
 * around it can complete. Anything deeper is bounded by the bracket around
 * it, which has already gathered what silence there is into its own skips.
 */
export function settleClaims(
  claims: readonly TupletClaim[],
  voice: VoiceTail,
  context: ReadingContext,
): Fraction {
  for (const [index, claim] of claims.entries()) {
    // A bracket an earlier one took in whole is no longer there to settle.
    if (!claim.within.includes(claim.tuplet as SequenceItem)) continue
    settleClaim(claim, undefined, voice, claims[index + 1], context)
  }
  return voice.end
}

/**
 * Writes one bracket, outermost first.
 *
 * A bracket's written statement needs its children's written outers, and a
 * child's outer needs the frame the bracket ends up writing in. That frame is
 * fixed by the content that does not wait, so one recursive pass does both: fix
 * the frame, hand it down, then measure what the bracket holds.
 *
 * `rate` is the frame the bracket around it writes in, unset for a bracket
 * standing in the voice's own list or one whose parent's frame says nothing.
 */
function settleClaim(
  claim: TupletClaim,
  rate: Fraction | undefined,
  voice: VoiceTail | undefined,
  next: TupletClaim | undefined,
  context: ReadingContext,
): void {
  const inside = frameOf(claim)
  for (const child of claim.children) {
    settleClaim(child, inside, undefined, undefined, context)
  }
  // A skip stands for the measure time the cursor passed over, whatever the
  // frame. Written in the settled frame, it goes on standing for that time.
  if (inside) {
    for (const skip of claim.skips) skip.space.duration = multiplyFractions(skip.spent, inside)
  }

  // Measured now that what the bracket holds is final: a bracket dropped
  // inside it leaves what it held where it stood.
  const held = writtenLengthOf(claim.tuplet.content)
  const sounded = rate
    ? multiplyFractions(claim.spent, rate)
    : divideFractions(claim.spent, claim.frame)
  // A ratio states two things, and both have to hold for it to stand: it
  // counts what the bracket holds, and it gives the notes the time they take.
  const misfits = compareFractions(held, quantityLength(claim.tuplet.inner))
  const mistimed = compareFractions(sounded, quantityLength(claim.tuplet.outer))
  if (!claim.derived && misfits === 0 && mistimed === 0) return

  if (voice && complete(claim, held, sounded, voice, next, context)) return
  rewrite(claim, held, misfits, mistimed, sounded, context)
}

/**
 * How much written length a bracket uses for each unit of measure time,
 * read off the content that does not wait for it.
 *
 * Everything a bracket holds but a bracket of its own and a skip is already
 * written at a length the source gave it, and the time those took is the rest
 * of the bracket's own, which together give the frame. Undefined where it
 * holds nothing else, or where what it holds took no time, and the frame says
 * nothing.
 *
 * A skip is none of them. Its written length came from the ratios open when
 * it was filled rather than from the source, so it shows the frame the
 * bracket opened with and not the one it ends up with.
 */
function frameOf(claim: TupletClaim): Fraction | undefined {
  const waiting = new Set<SequenceItem>()
  let waitingSpent = fraction(0)
  for (const child of claim.children) {
    waiting.add(child.tuplet as SequenceItem)
    waitingSpent = addFractions(waitingSpent, child.spent)
  }
  for (const skip of claim.skips) {
    waiting.add(skip.space as SequenceItem)
    waitingSpent = addFractions(waitingSpent, skip.spent)
  }
  const restWritten = writtenLengthOf(claim.tuplet.content.filter((item) => !waiting.has(item)))
  const restSpent = subtractFractions(claim.spent, waitingSpent)
  if (restSpent.num <= 0 || restWritten.num <= 0) return undefined
  return divideFractions(restWritten, restSpent)
}

/** Takes a bracket out of the list it stands in, leaving what it held. */
export function unwrapTuplet(within: SequenceItem[], tuplet: ReadTuplet): void {
  const left = within.flatMap((item) =>
    item === (tuplet as SequenceItem) ? tuplet.content : [item],
  )
  within.splice(0, within.length, ...left)
}

/**
 * States a bracket over what it holds against the time it took, and reports
 * where the ratio that leaves it is not one MNX can carry or is not the one
 * the source drew.
 */
function rewrite(
  claim: TupletClaim,
  held: Fraction,
  misfits: number,
  mistimed: number,
  sounded: Fraction,
  context: ReadingContext,
): void {
  const { tuplet, element } = claim
  const drawn = tuplet.inner.value
  // The length the ratio the source drew gives it, which is what it takes
  // where no pair of note values states the time its notes do.
  const drawnOuter = quantityLength(tuplet.outer)
  // How the bracket parts from the ratio the source stated: its content does
  // not come to what the ratio counts, or its notes do not take the time the
  // ratio gives them.
  const parts =
    misfits !== 0
      ? `its written content ${misfits < 0 ? 'falls short of' : 'overruns'} the ratio`
      : `its notes take ${mistimed < 0 ? 'less' : 'more'} time than the ratio gives them`
  scaleToContent(tuplet, drawn, held, sounded)

  if (compareFractions(held, quantityLength(tuplet.inner)) !== 0) {
    // MNX counts both sides of a ratio in note values, and a note value
    // lasts a power of two of a whole note, dots included. A quarter
    // sounding a sixth of a whole note is one quarter in the time of two
    // thirds of a quarter, which no pair of them states. MNX also requires a
    // tuplet's content to come to its inner, so the bracket cannot stand over
    // the time its notes take. It takes the time its own ratio gives it
    // instead, and states that over what it holds.
    scaleToContent(tuplet, drawn, held, drawnOuter)
    const counts = compareFractions(held, quantityLength(tuplet.inner)) === 0
    // A bracket no pair of note values counts cannot be drawn: what it
    // holds takes its place, written as it stands.
    if (!counts) unwrapTuplet(claim.within, tuplet)
    context.report(
      'unrepresentable:tuplet-ratio',
      `A tuplet parts from the ratio the source states for it: ${parts}. No pair of ` +
        'note values states the ratio between the notes written and the time they take. ' +
        (counts
          ? 'The tuplet counts what it holds and takes the time its stated ratio gives ' +
            'it, which is not the time the source gives its notes.'
          : 'No pair of them counts what it holds against that ratio either, so the ' +
            'tuplet is not converted and its notes are written as they stand.'),
      element,
    )
  } else if (claim.stated && !claim.cut) {
    // The source drew a bracket the notes under it do not bear out, so the
    // ratio is rewritten to state what they do. Reported only where the
    // source stated that ratio for this bracket: one read from its first note
    // is reported where it is read, one the converter divided out of a
    // cumulative ratio says nothing about what the source drew, and one the
    // barline cut holds less because the converter cut it.
    context.report(
      'inconsistent:tuplet',
      `A tuplet parts from the ratio the source states for it: ${parts}. The ratio is ` +
        'rewritten over the notes the bracket holds and the time they take.',
      element,
    )
  }
}

/**
 * Completes a bracket holding less than the ratio the source stated counts,
 * from the silence around it, and keeps that ratio. True where it did.
 *
 * Three things have to hold. The source has to have stated the ratio for this
 * bracket, so that keeping it keeps what the source drew: a run the ratio
 * alone opens is bounded by the skip after it rather than reaching over it,
 * and a ratio read off the bracket's first note speaks for that note alone.
 * The notes it holds have to have sounded at that ratio, so that completing
 * the content completes the time as well. And its own reading has to be one
 * no pair of note values states, because a bracket that states its content
 * against the time it took already says what the source drew.
 *
 * A bracket the barline cut is none of these: the rest of it is in the next
 * measure, not in silence.
 *
 * What the ratio counts is tried in the value the source stated and then in
 * narrower ones, so that a bracket wider than the silence around it is still
 * completed where the same counts a value narrower fit.
 */
function complete(
  claim: TupletClaim,
  held: Fraction,
  sounded: Fraction,
  voice: VoiceTail,
  next: TupletClaim | undefined,
  context: ReadingContext,
): boolean {
  const { stated, tuplet } = claim
  if (!stated || claim.derived || claim.cut) return false
  const ratio = ratioOf(stated.inner, stated.outer)
  if (compareFractions(claim.spent, multiplyFractions(held, ratio)) !== 0) return false
  if (statesRatio(tuplet.inner.value, held, sounded)) return false

  const at = voice.content.indexOf(tuplet as SequenceItem)
  const before = skipBefore(voice.content, at)
  const adopted = adoptable(claim, ratio, voice, next)
  const run = adopted?.notes ?? []
  // How far the voice is written before the bracket, and the time the bracket
  // and the run after it take before either is completed.
  const writtenBefore = writtenLengthOf(voice.content.slice(0, at))
  const sounding = run.reduce((total, note) => addFractions(total, note.time), claim.spent)
  const taken = countings(stated).flatMap((counted, narrower) => {
    const missing = subtractFractions(quantityLength(counted.inner), held)
    // A narrower value counts less, so once the bracket holds what the ratio
    // counts, no narrower one leaves anything for the silence to complete.
    if (missing.num <= 0) return []
    const silence = multiplyFractions(missing, ratio)
    const lead = leadOf(claim, silence, before?.space, voice.measure, counted.outer)
    // The notes of the run after the bracket come next, whole notes at a
    // time, and only while what is left of the bracket has room for one.
    let left = subtractFractions(silence, lead)
    let moved = 0
    for (const note of run) {
      if (compareFractions(note.time, left) > 0) break
      left = subtractFractions(left, note.time)
      moved += 1
    }
    // The run stands between the bracket and the silence beyond it, so that
    // silence is the bracket's only once the whole run has moved in.
    const silent =
      adopted && moved < run.length
        ? NO_SILENCE
        : silenceAfter(voice, adopted ? at + 1 : at, addFractions(writtenBefore, sounding))
    return compareFractions(silent.time, left) < 0
      ? []
      : [{ counted, narrower, lead, moved, left, silent }]
  })[0]
  if (!taken) return false

  tuplet.inner = taken.counted.inner
  tuplet.outer = taken.counted.outer
  adopt(claim, voice, adopted, taken.moved)
  // Whatever the bracket takes in was drawn outside it in the source.
  if (adopted && taken.moved > 0) {
    context.report(
      'inconsistent:tuplet',
      'A tuplet holds less than its ratio counts, and what stands after it sounds at that ' +
        `ratio. ${adopted.run ? 'Those notes are' : 'That rest is'} drawn inside the ` +
        'bracket, where the source draws ' +
        `${adopted.run ? 'them' : 'it'} outside.`,
      claim.element,
    )
  }
  // The counts the source states are kept, against a note value narrower than
  // the one it counts them in. The first counting is the one the source
  // states, so anything past it is narrower.
  if (taken.narrower > 0) {
    context.report(
      'inconsistent:tuplet',
      'A tuplet holds less than its ratio counts, and the silence around it is less than ' +
        'that ratio needs in the note value it counts. The same counts are stated in a ' +
        'narrower note value, which is as wide as the bracket can be here.',
      claim.element,
    )
  }
  takeSilence(claim, voice, taken.lead, taken.left, taken.silent.span, ratio)
  return true
}

/**
 * The notes of a run the ratio alone opened standing straight after a
 * bracket, in the order the source wrote them.
 *
 * Such a run states the ratio the bracket states and no bracket of its own,
 * so its notes already sound at that ratio and a bracket stopped before them
 * can take them in without changing a time. Empty where no such run stands
 * there.
 */
function adoptable(
  claim: TupletClaim,
  ratio: Fraction,
  voice: VoiceTail,
  next: TupletClaim | undefined,
): Adoptable | undefined {
  const after = voice.content[voice.content.indexOf(claim.tuplet as SequenceItem) + 1]
  if (after === undefined) return undefined
  // A rest the source drew as one of the tuplet's own notes and left outside
  // the bracket: its written value lasts what it lasts only at the bracket's
  // ratio. A rest that lasts what it is written as is silence beside the
  // bracket, not a note of it.
  if (after.kind === 'event' && after.body.kind === 'rest') {
    const time = voice.spent.get(after)
    const drawn = multiplyFractions(writtenLengthOf([after]), ratio)
    if (!time || compareFractions(time, drawn) !== 0) return undefined
    return { run: undefined, notes: [{ item: after, time }] }
  }
  // A run the ratio alone opened. Its notes have to have sounded at the
  // bracket's ratio, as the bracket's own do, which is what lets them move
  // inside without changing a time. It says nothing about the value the run
  // counts its own ratio in: that only sets how wide each of its notes is,
  // which the fit tests below.
  if (!next?.unbracketed || after !== (next.tuplet as SequenceItem)) return undefined
  const held = writtenLengthOf(next.tuplet.content)
  if (compareFractions(next.spent, multiplyFractions(held, ratio)) !== 0) return undefined
  return {
    run: next,
    notes: next.tuplet.content.map((item) => ({
      item,
      time: multiplyFractions(writtenLengthOf([item]), ratio),
    })),
  }
}

/**
 * Moves the first `moved` items standing after a bracket inside it. A run the
 * whole of which moves in is left holding nothing, so it goes with them.
 */
function adopt(
  claim: TupletClaim,
  voice: VoiceTail,
  adopted: Adoptable | undefined,
  moved: number,
): void {
  if (!adopted || moved === 0) return
  const moving = adopted.notes.slice(0, moved)
  const taken = moving.map((one) => one.item)
  const { run } = adopted
  claim.tuplet.content.push(...taken)
  if (!run) {
    voice.content.splice(voice.content.indexOf(taken[0] as SequenceItem), 1)
    return
  }
  run.tuplet.content = run.tuplet.content.filter((item) => !taken.includes(item))
  if (run.tuplet.content.length === 0) {
    voice.content.splice(voice.content.indexOf(run.tuplet as SequenceItem), 1)
    return
  }
  // What is left of the run begins where the bracket now ends, and takes the
  // time of what it still holds. Settled against the time it took before,
  // what it holds would be stated over the time of the notes it gave up.
  const time = moving.reduce((total, one) => addFractions(total, one.time), fraction(0))
  run.spent = subtractFractions(run.spent, time)
  run.openEnd = addFractions(run.openEnd, time)
  // A skip that moved is written in the bracket's frame now, not the run's.
  run.skips = run.skips.filter((skip) => !taken.includes(skip.space as SequenceItem))
}

/**
 * The ratio the source stated, and then the same counts against narrower
 * values: three halves in the time of two are three quarters in the time of
 * two, a quarter narrower.
 *
 * Widest first, so the value the source counts in is the one taken wherever
 * the silence fits it. A narrower one is a reading of the source's counts
 * over a bracket the source did not draw that wide, which the caller reports.
 * It is the reading a source that leaves <normal-type> off asks for, since
 * the value its ratio then counts is the bracket's first note's rather than
 * anything the source said about the bracket.
 */
function countings(stated: { inner: NoteValueQuantity; outer: NoteValueQuantity }): {
  inner: NoteValueQuantity
  outer: NoteValueQuantity
}[] {
  const counted = []
  let inner = lengthOf(stated.inner.value)
  let outer = lengthOf(stated.outer.value)
  // Halving ends where a side is no longer a value a note is written with,
  // which is below a 1024th, dots kept.
  let innerValue = noteValueOf(inner)
  let outerValue = noteValueOf(outer)
  while (innerValue && outerValue) {
    counted.push({
      inner: { value: innerValue, multiple: stated.inner.multiple },
      outer: { value: outerValue, multiple: stated.outer.multiple },
    })
    inner = multiplyFractions(inner, fraction(1, 2))
    outer = multiplyFractions(outer, fraction(1, 2))
    innerValue = noteValueOf(inner)
    outerValue = noteValueOf(outer)
  }
  return counted
}

/**
 * The skip standing straight before a bracket, and where it stands. A grace
 * group takes none of the measure's time, so one written between the two
 * leaves the skip standing straight before the bracket still.
 */
function skipBefore(
  content: readonly SequenceItem[],
  at: number,
): { at: number; space: Space } | undefined {
  let index = at - 1
  while (content[index]?.kind === 'grace') index -= 1
  const item = content[index]
  return item?.kind === 'space' ? { at: index, space: item } : undefined
}

/**
 * How much of the silence a short bracket is missing stands before its notes.
 * The bracket starts where a multiple of its outer from the barline puts it,
 * which is where the beat it divides begins, provided the skip before it
 * holds that much and the bracket is missing that much. Otherwise all of it
 * stands after.
 */
function leadOf(
  claim: TupletClaim,
  silence: Fraction,
  before: Space | undefined,
  measure: MeasureExtent,
  outer: NoteValueQuantity,
): Fraction {
  const none = fraction(0)
  if (!before) return none
  const beat = quantityLength(outer)
  const over = subtractFractions(claim.openEnd, measure.beatsFrom)
  const beats = divideFractions(over, beat)
  const lead = subtractFractions(
    over,
    multiplyFractions(beat, fraction(Math.floor(beats.num / beats.den))),
  )
  if (compareFractions(lead, silence) > 0) return none
  if (compareFractions(lead, before.duration) > 0) return none
  return lead
}

/**
 * The measure time the voice passes over in silence straight after a bracket,
 * and how many of the voice's items that silence runs over: the skips written
 * there, and the measure's tail where nothing sounds after them. A
 * grace group takes none of the measure's time, so it neither gives silence
 * nor ends it, and the bracket may reach over one.
 *
 * `written` is how far the voice is written through item `at`, which is the
 * bracket or, where the bracket takes in the run after it, that run.
 */
function silenceAfter(
  voice: VoiceTail,
  at: number,
  written: Fraction,
): { time: Fraction; span: number } {
  let time = fraction(0)
  let span = 0
  for (const item of voice.content.slice(at + 1)) {
    if (item.kind !== 'space' && item.kind !== 'grace') return { time, span }
    if (item.kind === 'space') time = addFractions(time, item.duration)
    span += 1
  }
  // A <duration> that differs from the written value kept moves the cursor
  // away from what is written. The tail is the shorter of what the cursor
  // leaves of the measure and what the written values leave of the score's
  // time signature. Where either is used up, the voice has no tail.
  const sounded = subtractFractions(voice.measure.bound, voice.end)
  const scoreEnd = voice.measure.written
  const left = scoreEnd && subtractFractions(scoreEnd, addFractions(written, time))
  const tail = left && compareFractions(left, sounded) < 0 ? left : sounded
  return { time: tail.num > 0 ? addFractions(time, tail) : time, span }
}

/**
 * Draws the silence a short bracket needs inside it: `lead` off the skip
 * before it, then `after` off the skips and the measure's tail beyond it.
 * Everything taken in is written in the bracket's own frame, which the ratio
 * the source stated gives it.
 *
 * A grace group standing in the span the bracket takes in moves inside with
 * it, having been drawn where the bracket now runs.
 */
function takeSilence(
  claim: TupletClaim,
  voice: VoiceTail,
  lead: Fraction,
  after: Fraction,
  span: number,
  ratio: Fraction,
): void {
  const written = (time: Fraction): Space => ({
    kind: 'space',
    duration: divideFractions(time, ratio),
  })
  const { content } = claim.tuplet
  const at = voice.content.indexOf(claim.tuplet as SequenceItem)
  const before = skipBefore(voice.content, at)
  if (!isZero(lead) && before) {
    // The grace groups between the skip and the bracket stand in the span the
    // lead covers, so they move inside the bracket with it.
    content.unshift(...voice.content.splice(before.at + 1, at - before.at - 1))
    content.unshift(written(lead))
    const left = subtractFractions(before.space.duration, lead)
    if (isZero(left)) voice.content.splice(before.at, 1)
    else voice.content[before.at] = { kind: 'space', duration: left }
  }

  // The silence after runs over `span` items, every one of them a skip or a
  // grace group. Each is taken in while the bracket is still short, and what
  // the bracket does not need is put back where it stood.
  const from = voice.content.indexOf(claim.tuplet as SequenceItem) + 1
  const kept: SequenceItem[] = []
  let taken = fraction(0)
  for (const item of voice.content.splice(from, span)) {
    if (compareFractions(taken, after) >= 0) {
      kept.push(item)
      continue
    }
    if (item.kind !== 'space') {
      content.push(item)
      continue
    }
    const left = subtractFractions(after, taken)
    if (compareFractions(item.duration, left) > 0) {
      kept.push({ kind: 'space', duration: subtractFractions(item.duration, left) })
      content.push(written(left))
      taken = after
      continue
    }
    taken = addFractions(taken, item.duration)
    content.push(written(item.duration))
  }
  voice.content.splice(from, 0, ...kept)

  // What the skips did not give comes from the measure's tail, which carries
  // the voice that much further.
  const tail = subtractFractions(after, taken)
  if (!isZero(tail)) {
    content.push(written(tail))
    voice.end = addFractions(voice.end, tail)
  }
}
