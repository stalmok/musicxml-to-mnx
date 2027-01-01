// The passes that wait for a measure to be whole: closing what is still open at
// the barline, settling the brackets and the measure rests, and stating each
// line as a sequence.

import { compareFractions, fraction } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { XmlElement } from '../../xml/parse.js'
import type { BeamedRun } from '../notation/beams.js'
import { highestFirst, notesWritten } from '../part/lines.js'
import type { PartLines, PlacedLine, WrittenLine } from '../part/lines.js'
import type { CarriedOverBarline, CarriedTupletStop, MeasureExtent } from '../notation/tuplets.js'
import type { EventTimeline, MeasureTimeline } from '../shared/timeline.js'
import type { Arpeggios } from '../notation/arpeggios.js'
import { settleCandidateRest, settleFillingRest } from './restForms.js'
import type { Arpeggio, Event, KitComponent, Sequence, SequenceItem } from '../../model/score.js'
import { lengthOf } from '../shared/duration.js'
import type { HiddenRest, VoiceBuilder, VoiceLayers } from './voiceLine.js'
import type { ReadingContext } from '../shared/readingContext.js'

/** What the measure builder read, for the passes that wait for the measure to be whole. */
export interface ReadMeasure {
  readonly voices: ReadonlyMap<string | undefined, VoiceLayers>
  readonly timeline: MeasureTimeline
  readonly arpeggios: Arpeggios
  readonly lines: PartLines
  /** The stops carried in from the measures before that the measure did not meet. */
  readonly carriedStops: readonly CarriedTupletStop[]
  /** The first note naming no voice, for the report where others name one. */
  readonly unnamedNote: XmlElement | undefined
  /** The furthest the cursor ran in the measure. */
  readonly furthest: Fraction
  /** Where the music of the measure ends. See MeasureCursor.end. */
  readonly end: Fraction
}

/**
 * Where the beats line up, the time signature the part's measure runs
 * against, which is the score's where the part states none, and the score's,
 * which no measure may run past. Each is unset where none is stated.
 */
export interface MeasureOpening {
  anchor: 'start' | 'end'
  signature: Fraction | undefined
  scoreSignature: Fraction | undefined
}

/** What a measure holds once every pass that waits for it to be whole has run. */
export interface FinishedMeasure {
  /** Each voice's events, in order, for its beams to be read from. */
  beamedRuns: BeamedRun[]
  arpeggios: Arpeggio[]
  sequences: Sequence[]
  /** What is handed on to the next measure. */
  carried: CarriedOverBarline
}

/**
 * Closes the measure once every element of it is read, running the passes
 * that wait for the measure to be whole in the order each needs the one
 * before it.
 *
 * A rest filling the measure takes its form first, because the brackets
 * read what stands beside them: as a space it would be silence a bracket
 * can take in. Tuplets close next: what a bracket writes turns on what it
 * holds, on the frame the brackets around it write in, and on the silence
 * after it. A rest that is the whole of its voice only once the brackets
 * are written is then read as the measure's rest. A hidden rest read as an
 * event becomes a space only after both, because each reads it as the rest it
 * is. Then every event of the measure is in, so a hairpin's and an octave
 * shift's stop can each be told which one it covers, whatever order the source
 * wrote them in. A rest read as an event and then stated on the sequence, or as
 * a space, still counts as one there.
 */
export function finishMeasure(
  measure: ReadMeasure,
  opening: MeasureOpening,
  settleSpanCovers: (length: Fraction, timeline: EventTimeline) => void,
  /** The components this part strikes, which is where a kit note's height is. */
  kit: ReadonlyMap<string, KitComponent>,
  context: ReadingContext,
  line: number,
): FinishedMeasure {
  // A tremolo still open is the innermost frame of its line, so it is
  // converted before anything around it closes.
  const tremolos = convertOpenTremolos(measure, context, line)
  // A tuplet the source stated as a ratio with no bracket has no stop to
  // close it, so the measure's end is where its run ends.
  closeImpliedTuplets(measure, context, line)
  const carried = { tupletStops: closeAtBarline(measure, context, line), tremolos }

  // A pickup measure's beats line up with the barline it ends on, and it
  // has no silence past its own end.
  const { furthest, end } = measure
  const { anchor, signature, scoreSignature } = opening
  const length =
    anchor === 'start' && signature && compareFractions(signature, end) > 0 ? signature : end
  settleFillingRests(measure, scoreSignature)
  // A bracket takes in no silence past the score's time signature, since a
  // measure that runs past it is refused.
  const bound =
    scoreSignature && compareFractions(length, scoreSignature) > 0 ? scoreSignature : length
  settleBrackets(
    measure,
    {
      beatsFrom: anchor === 'end' ? furthest : fraction(0),
      bound,
      written: scoreSignature,
    },
    context,
  )
  settleCandidateRests(measure)
  writeHiddenRests(measure, scoreSignature)

  settleSpanCovers(length, measure.timeline)

  const placed = placeLines(measure)
  return {
    beamedRuns: beamedRuns(measure, placed),
    arpeggios: measure.arpeggios.settle(context, kit, (event) => staffOf(measure, event)),
    sequences: sequences(measure, placed, context),
    carried,
  }
}

/**
 * Matches each line the measure states to a line of the part, and carries
 * on the open beam each line that opens with a continue or end joins.
 */
function placeLines(measure: ReadMeasure): ReadonlyMap<VoiceBuilder, PlacedLine> {
  const ranked = new Map(
    [...measure.voices].map(([voice, { layers }]) => [voice, byHeight(soundingLines(layers))]),
  )
  const lines = measure.lines.measure(
    new Map([...ranked].map(([voice, layers]) => [voice, layers.map((layer) => written(layer))])),
  )
  const placed = new Map<VoiceBuilder, PlacedLine>()
  for (const [voice, layers] of ranked) {
    for (const [rank, layer] of layers.entries()) {
      const line = lines.get(voice)?.[rank] as PlacedLine
      placed.set(layer, line)
      if (line.beamFrom) layer.beams.continueFrom(line.beamFrom)
    }
  }
  return placed
}

/** What a line of the measure writes, for the part to match it by. */
function written(builder: VoiceBuilder): WrittenLine {
  const { beams, lastEvent } = builder
  return {
    staff: commonestStaff(builder.placed.map((placed) => placed.staff)),
    ...notesWritten(builder.tuplets.content()),
    carriesBeam: beams.carriesOn(),
    leavesBeamOpen: beams.leavesOpen(lastEvent?.id) ? { staff: lastEvent?.staff } : undefined,
  }
}

/** The staff an event was placed on, or nothing where it named none. */
function staffOf(measure: ReadMeasure, event: Event): number | undefined {
  return allBuilders(measure)
    .flatMap((builder) => builder.placed)
    .find((placed) => placed.event === event)?.staff
}

/** What every voice said about its beams, voice by voice. */
function beamedRuns(
  measure: ReadMeasure,
  placed: ReadonlyMap<VoiceBuilder, PlacedLine>,
): BeamedRun[] {
  const layers = [...measure.voices.values()].flatMap(({ layers }) => rankedLines(layers))
  return [
    ...layers.map((layer) => layer.beams.run(placed.get(layer)?.key, layer.lastEvent?.id)),
    ...layers.flatMap((layer) => layer.beams.graceRuns()),
  ]
}

/**
 * Closes any tuplet the ratio alone opened, in every voice. A run of such
 * notes ends where the measure does, whether or not it filled its ratio.
 */
function closeImpliedTuplets(measure: ReadMeasure, context: ReadingContext, line: number): void {
  for (const builder of allBuilders(measure)) {
    builder.tuplets.closeImplied(builder.end, context, line)
  }
}

/**
 * Converts each two-note tremolo still open at the barline as the plain
 * note it holds, and hands back the voices it is open in.
 */
function convertOpenTremolos(
  measure: ReadMeasure,
  context: ReadingContext,
  line: number,
): (string | undefined)[] {
  const carried: (string | undefined)[] = []
  for (const [voice, layers] of measure.voices) {
    for (const builder of layers.layers) {
      const tremolo = builder.tuplets.convertUnclosedTremolo(context.path, line)
      if (!tremolo) continue
      context.report(
        'unclosed:tremolo',
        'A two-note tremolo is still open at the barline. Its note is converted as a ' +
          'plain note, half the value it is written as, and so is the note that stops it ' +
          'where that is the next note of its voice.',
        tremolo,
      )
      carried.push(voice)
    }
  }
  return carried
}

/**
 * Settles what the measure leaves open at its barline, and hands back the
 * stops the measures after it will meet with nothing to close.
 *
 * A stop carried in and not met here is handed on with them. The source may
 * write it any number of measures later, and a stop that closes nothing is
 * passed over rather than refusing the file, as one whose start was dropped
 * already is.
 */
function closeAtBarline(
  measure: ReadMeasure,
  context: ReadingContext,
  line: number,
): CarriedTupletStop[] {
  const carried = [...measure.carriedStops]
  for (const [voice, layers] of measure.voices) {
    for (const builder of layers.layers) {
      const numbers = builder.tuplets.closeAtBarline(builder.end, context, line)
      carried.push(...numbers.map((number) => ({ voice, number })))
    }
  }
  return carried
}

function settleFillingRests(measure: ReadMeasure, bound: Fraction | undefined): void {
  for (const builder of allBuilders(measure)) {
    const rest = builder.measureRest
    if (rest?.origin !== 'fills') continue
    const form = settleFillingRest(builder, rest, bound)
    if (form === 'event') {
      measure.timeline.add(rest.at, rest.placed.staff, false)
    }
    rest.reports[form]?.()
  }
}

/**
 * Settles every bracket of the measure, the measure being whole. What a
 * bracket writes turns on what it holds once the brackets inside it are
 * written, on the frame the brackets around it write in, and on the silence
 * after it.
 *
 * `extent` is the measure's own shape: where its beats line up, how far it
 * runs, and the time signature it runs against.
 */
function settleBrackets(
  measure: ReadMeasure,
  extent: MeasureExtent,
  context: ReadingContext,
): void {
  for (const builder of allBuilders(measure)) {
    const voice = {
      end: builder.end,
      measure: extent,
      spent: builder.spent,
    }
    builder.end = builder.tuplets.settle(voice, context)
  }
}

function settleCandidateRests(measure: ReadMeasure): void {
  for (const builder of allBuilders(measure)) {
    const rest = builder.measureRest
    if (rest?.origin !== 'candidate') continue
    settleCandidateRest(builder, rest, measure.arpeggios.isMarked(rest.event))
  }
}

/**
 * Writes each hidden rest that holds nothing drawn as a space. One the
 * sequence states as the measure's rest gives way to a space of the time it
 * lasts, no further than `bound`. Any other takes the time of its value, which
 * the brackets around it scale as they do the rest's. One a melisma line may
 * end at stays an event, and is held with the space it may give way to.
 */
function writeHiddenRests(measure: ReadMeasure, bound: Fraction | undefined): void {
  for (const builder of allBuilders(measure)) {
    const { hiddenRests, measureRest } = builder
    if (hiddenRests.size === 0) continue
    const withinBound = (lasts: Fraction) =>
      bound && compareFractions(lasts, bound) > 0 ? bound : lasts
    if (builder.fullMeasure && measureRest?.origin === 'candidate') {
      const { lasts } = hiddenRests.get(measureRest.event) as HiddenRest
      builder.fullMeasure = undefined
      builder.tuplets.append({ kind: 'space', duration: withinBound(lasts) })
      continue
    }
    const content = builder.tuplets.content()
    for (const [rest, { lasts, hold }] of hiddenRests) {
      if (!hold) continue
      const whole = content.length === 1 && content[0] === rest
      hold({ kind: 'space', duration: whole ? withinBound(lasts) : lengthOf(rest.value) }, whole)
      hiddenRests.delete(rest)
    }
    const written = (item: SequenceItem): SequenceItem => {
      if (item.kind === 'tuplet') return { ...item, content: item.content.map(written) }
      return item.kind === 'event' && hiddenRests.has(item)
        ? { kind: 'space', duration: lengthOf(item.value) }
        : item
    }
    builder.tuplets.changeItems(written)
  }
}

/**
 * The sequences, in the order their voices first appeared.
 *
 * A voice belongs to the staff that holds most of its time, and only the
 * events that reach across to another say so. Choosing the commonest that
 * way keeps the overrides to the notes that cross.
 */
function sequences(
  measure: ReadMeasure,
  placed: ReadonlyMap<VoiceBuilder, PlacedLine>,
  context: ReadingContext,
): Sequence[] {
  // A note that names no voice goes into its own bucket. Beside notes that do
  // name a voice, that splits one measure into two sequences with no way to
  // know the source meant them apart, so the split is reported rather than
  // silent.
  const unnamed = measure.unnamedNote
  if (unnamed && measure.voices.size > 1 && measure.voices.has(undefined)) {
    context.report(
      'missing:voice',
      'A note names no voice while others in the measure do. It is kept as a ' + 'separate line.',
      unnamed,
    )
  }

  const sounding = new Map(
    [...measure.voices].map(([voice, { layers }]) => [voice, soundingLines(layers)]),
  )

  for (const [voice, layers] of sounding) {
    // Undefined for a voice that sounds one line, which is the voice's
    // first and was opened by nothing.
    const openedAt = layers[1]?.openedAt
    if (openedAt === undefined) continue
    context.report(
      'inconsistent:voice',
      `Voice ${voice ?? '(unnamed)'} sounds ` +
        `${String(layers.length)} lines at once in this measure. Each is kept as a ` +
        'separate sequence.',
      openedAt,
    )
  }

  return [...sounding].flatMap(([, layers]) => {
    return layers.map((builder) => {
      const staff = commonestStaff(builder.placed.map((placed) => placed.staff))

      // Only the events that reach across to another staff say so.
      for (const placed of builder.placed) {
        if (placed.event && placed.staff !== undefined && placed.staff !== staff) {
          placed.event.staff = placed.staff
        }
      }

      const named = {
        staff,
        voice: placed.get(builder)?.name,
      }
      return builder.fullMeasure
        ? { ...named, content: [], fullMeasure: builder.fullMeasure }
        : { ...named, content: builder.tuplets.content(), fullMeasure: undefined }
    })
  })
}

/** Every sequence of every voice, voice by voice. */
function allBuilders(measure: ReadMeasure): VoiceBuilder[] {
  return [...measure.voices.values()].flatMap((layers) => layers.layers)
}

/**
 * The lines of a voice that the measure states. A line opened for a note that
 * was then dropped holds nothing, and a sequence stating nothing is not a line
 * the source drew. The voice's first line stays whatever it holds, so a voice
 * that wrote nothing is the one empty sequence it always was.
 */
function soundingLines(layers: readonly VoiceBuilder[]): VoiceBuilder[] {
  return layers.filter(
    (builder, index) =>
      index === 0 || builder.tuplets.content().length > 0 || builder.fullMeasure !== undefined,
  )
}

/**
 * The lines of a voice in the order of their rank, which is the order the
 * part matches them in. The lines the measure does not state come last.
 */
function rankedLines(layers: readonly VoiceBuilder[]): VoiceBuilder[] {
  const sounding = soundingLines(layers)
  return [...byHeight(sounding), ...layers.filter((layer) => !sounding.includes(layer))]
}

function byHeight(layers: readonly VoiceBuilder[]): readonly VoiceBuilder[] {
  return highestFirst(layers, (layer) => layer.tuplets.content())
}

/** The staff a voice is mostly on, or nothing when it names no staff. */
function commonestStaff(staves: readonly (number | undefined)[]): number | undefined {
  const counts = new Map<number, number>()
  for (const staff of staves) {
    if (staff !== undefined) counts.set(staff, (counts.get(staff) ?? 0) + 1)
  }

  let commonest: number | undefined
  let seen = 0
  // Ties go to the staff seen first, which the insertion order gives.
  for (const [staff, count] of counts) {
    if (count > seen) {
      commonest = staff
      seen = count
    }
  }
  return commonest
}
