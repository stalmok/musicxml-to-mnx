// Merges the measures each part states into the score's measures, and reports
// where the parts disagree.

import type { Ending, Key, TimeSignature } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import type { ReportContext, WarningCollector } from '../shared/collector.js'
import type { Stated } from '../shared/element.js'
import {
  compareMarks,
  restatesColor,
  sameFermata,
  sameNumbers,
  sameRepeatEnd,
  sameSign,
} from '../part/globalMeasures.js'
import type {
  KeysAcrossParts,
  NavigationMark,
  ReadGlobalMeasure,
  ReadJump,
  StatedSign,
  TimeDifference,
} from '../part/globalMeasures.js'
import { takeGraceIndex } from '../part/graceMarks.js'
import type { StatedTempo } from '../part/measureMarks.js'
import { canShareNote } from '../shared/places.js'
import type { ReadFine, ReadTempo } from '../shared/unfinished.js'

/** A part's signatures settled against the score's. */
export interface AcrossParts extends KeysAcrossParts {
  /** The key the score is in at each measure, settled over every part. */
  keys: readonly (Key | undefined)[]
  /** The time signature the part changes the score to at each measure, if it does. */
  times: readonly (TimeSignature | undefined)[]
  /** How the part's time signature differs from the score's at a measure, if it does. */
  timeDifferenceAt: (index: number) => TimeDifference | undefined
}

// Parts restate the same time; the first to declare one wins, so a later
// part repeating it is not treated as a change. A part declaring a different
// one cannot be carried, because MNX states one key and one time signature
// for the whole score, so the disagreement is reported. The keys are settled
// over every part before the merge. `target` is the score's measure list, and
// `measures` holds the part's <measure> elements.
export function mergeGlobalMeasures(
  target: ReadGlobalMeasure[],
  found: readonly ReadGlobalMeasure[],
  measures: readonly XmlElement[],
  part: string,
  { keys, keyDisagreesAt, times, timeDifferenceAt }: AcrossParts,
  warnings: WarningCollector,
): void {
  // The barline's rule below holds for every mark MNX states once on the
  // score's measure: parts stating different ones disagree about the one
  // mark, so that is reported. Each is compared by content where two parts
  // both state one; a part restating an equal one says nothing new.
  // `attribute` states the mark, where the element itself does not.
  const reportDifferingMark = <T>(
    name: string,
    attribute: string | undefined,
    inScore: Stated<T> | undefined,
    inPart: Stated<T> | undefined,
    same: (a: T, b: T) => boolean,
    context: ReportContext,
  ): void => {
    if (inScore === undefined || inPart === undefined || same(inScore.value, inPart.value)) return
    warnings.add(
      'unrepresentable:cross-part-mark',
      `The parts of this score state different ${name}s on this measure, and MNX ` +
        'states one there. The first stated is the one converted.',
      context,
      inPart.element,
      attribute,
    )
  }
  // Where the endings of the earlier parts run. MNX states each on the measure it
  // starts at, so one can overlap an ending that starts at another measure. Two that
  // start at one measure are compared there.
  const endings = target.flatMap(({ ending }, start) =>
    ending ? [{ start, end: start + ending.value.duration }] : [],
  )
  const overlapsAnother = ({ value: { duration } }: Stated<Ending>, at: number): boolean =>
    endings.some(({ start, end }) => start < at + duration && at < end)
  found.forEach((measure, index) => {
    const existing = target[index]
    // The measure's position, as every other report names it, not the
    // source's label.
    const context = { part, measure: index + 1 }
    const element = measures[index] as XmlElement
    if (keyDisagreesAt(index)) {
      warnings.addForMeasure(
        'unrepresentable:cross-part-key',
        'The parts of this score are in different keys, and MNX states one key for ' +
          'the score, so a part is drawn in a key its source does not state.',
        context,
        element,
        'key',
      )
    }
    const key = keys[index]
    if (key && !keyDisagreesAt(index) && key.color !== measure.key?.color) {
      warnings.addForMeasure(
        'unrepresentable:attribute',
        'The parts of this score do not all draw the key in one color, and MNX states ' +
          'one key for the score. The first key stated is the one converted.',
        context,
        element,
        'key',
        'color',
      )
    }
    const timeDifference = timeDifferenceAt(index)
    if (timeDifference === 'meter') {
      warnings.addForMeasure(
        'unrepresentable:cross-part-time',
        'The parts of this score are in different time signatures, and MNX states one ' +
          'for the score. The first stated is the one converted.',
        context,
        element,
        'time',
      )
    }
    if (timeDifference === 'symbol') {
      warnings.addForMeasure(
        'unrepresentable:attribute',
        'The parts of this score draw the time signature with different symbols, and MNX ' +
          'states one for the score. The first stated is the one converted.',
        context,
        element,
        'time',
        'symbol',
      )
    }
    // A barline is the whole score's: every part is cut at the same place,
    // and each usually writes the same thing. Parts writing different ones
    // disagree about the one line MNX can state, so that is reported.
    if (existing?.barline && measure.barline && existing.barline.value !== measure.barline.value) {
      warnings.add(
        'unrepresentable:cross-part-barline',
        'The parts of this score close this measure with different barlines, and MNX ' +
          'states one for the score. The first stated is the one converted.',
        context,
        measure.barline.element,
      )
    }
    // The number is the label the score writes over the measure, so parts
    // labelling the same measure differently is the source disagreeing with
    // itself. A part that gives none disagrees with nothing.
    if (
      existing?.number !== undefined &&
      measure.number !== undefined &&
      existing.number.value !== measure.number.value
    ) {
      warnings.add(
        'inconsistent:measure-number',
        `This measure is numbered ${String(existing.number.value)} by an earlier part and ` +
          `${String(measure.number.value)} by this one. The first is the one converted.`,
        context,
        measure.number.element,
        'number',
      )
    }
    reportDifferingMark(
      'repeat',
      undefined,
      existing?.repeatEnd,
      measure.repeatEnd,
      sameRepeatEnd,
      context,
    )
    reportDifferingMark('ending', undefined, existing?.ending, measure.ending, sameEnding, context)
    let ending = existing?.ending ?? measure.ending
    if (ending && !existing?.ending && overlapsAnother(ending, index)) {
      warnings.add(
        'unrepresentable:cross-part-mark',
        'The parts of this score state endings that overlap, and MNX states one over a ' +
          'measure. The first stated is the one converted.',
        context,
        ending.element,
      )
      ending = undefined
    }
    reportDifferingMark(
      'fermata',
      undefined,
      existing?.fermata,
      measure.fermata,
      sameFermata,
      context,
    )
    reportDifferingMark('fine', 'fine', existing?.fine, measure.fine, sameFine, context)
    reportDifferingMark(
      'jump',
      measure.jump?.value.sound,
      existing?.jump,
      measure.jump,
      sameJump,
      context,
    )
    target[index] = {
      key: keys[index],
      time: existing?.time ?? times[index],
      tempos: mergeTempos(existing?.tempos ?? [], measure.tempos, warnings),
      number: existing?.number ?? measure.number,
      barline: existing?.barline ?? measure.barline,
      // The three marks a part states as a plain yes follow a different rule
      // from the objects around them: a mark any part states is kept, and a
      // part not stating one is not disagreeing. A boolean cannot tell "no"
      // from "nothing said", so there is no disagreement to report.
      repeatStart: (existing?.repeatStart ?? false) || measure.repeatStart,
      repeatEnd: existing?.repeatEnd ?? measure.repeatEnd,
      ending,
      fermata: existing?.fermata ?? measure.fermata,
      // A segno, a coda, a Fine and a jump are the score's navigation marks,
      // restated in each part like the barline, so the first part to state
      // one wins.
      segno: mergeSigns(existing?.segno, measure.segno),
      coda: mergeSigns(existing?.coda, measure.coda),
      fine: mergeMarks(existing?.fine, measure.fine, sameFine),
      jump: mergeMarks(existing?.jump, measure.jump, sameJump),
      // Settled over every part once all are merged.
      multimeasureRest: undefined,
      // A break is one of those three, and is usually written into one part
      // only: the part not stating it leaves the layout to the parts that do.
      systemBreak: (existing?.systemBreak ?? false) || measure.systemBreak,
      pageBreak: (existing?.pageBreak ?? false) || measure.pageBreak,
    }
  })
}

/**
 * The first sign stated, with a later part's added to the others where it sits at
 * another point or is drawn differently.
 */
function mergeSigns(
  first: StatedSign | undefined,
  second: StatedSign | undefined,
): StatedSign | undefined {
  if (first && second && !sameSign(first.value, second.value)) {
    return { ...first, others: [...first.others, second] }
  }
  return mergeMarks(first, second, sameSign)
}

/** The first mark stated, on the grace note a later part gives for the same mark. */
function mergeMarks<Mark extends NavigationMark, Placed extends Stated<Mark>>(
  first: Placed | undefined,
  second: Placed | undefined,
  same: (a: Mark, b: Mark) => boolean,
): Placed | undefined {
  if (first && second && same(first.value, second.value)) {
    takeGraceIndex(first.value, second.value)
  }
  return first ?? second
}

function sameEnding(a: Ending, b: Ending): boolean {
  return (
    a.duration === b.duration &&
    a.open === b.open &&
    restatesColor(a, b) &&
    sameNumbers(a.numbers, b.numbers)
  )
}

function sameFine(a: ReadFine, b: ReadFine): boolean {
  return compareMarks(a, b) === 0 && restatesColor(a, b)
}

function sameJump(a: ReadJump, b: ReadJump): boolean {
  return compareMarks(a, b) === 0 && a.sound === b.sound
}

/**
 * A tempo belongs to the score, but MusicXML writes it inside a part, and
 * exporters often write the same mark into every part. Each mark is kept
 * once, whichever part states it.
 *
 * MNX holds a list, so two different tempos at one point would both be drawn
 * over the same beat. The first is kept and the disagreement reported, as for
 * every other mark the parts share.
 */
function mergeTempos(
  existing: readonly StatedTempo[],
  found: readonly StatedTempo[],
  warnings: WarningCollector,
): StatedTempo[] {
  const merged = [...existing]
  for (const tempo of found) {
    const same = merged.find((other) => sameTempo(other.value, tempo.value))
    if (same) {
      takeGraceIndex(same.value, tempo.value)
      continue
    }
    const at = merged.findIndex(({ value }) => canShareNote(value, tempo.value))
    if (at >= 0) {
      // A mark below existing.length is an earlier part's, and one at or past
      // it is this part's own. Only the wording of the report differs.
      const acrossParts = at < existing.length
      warnings.add(
        'inconsistent:tempo',
        acrossParts
          ? 'The parts of this score state different tempos at the same point in this ' +
              'measure. The first stated is the one converted.'
          : 'This part states two different tempos at the same point in this measure. ' +
              'The first is the one converted.',
        tempo.context,
        tempo.element,
      )
      continue
    }
    merged.push(tempo)
  }
  return merged
}

function sameTempo(a: ReadTempo, b: ReadTempo): boolean {
  return (
    a.bpm === b.bpm &&
    a.value.base === b.value.base &&
    a.value.dots === b.value.dots &&
    canShareNote(a, b)
  )
}
