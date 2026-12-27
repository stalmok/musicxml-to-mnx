// Whether a rest is its voice's rest through the measure, and placing it
// there, or dropping a rest written over it.
//
// MNX states a rest filling the measure on the sequence rather than as an
// event in it. MusicXML writes one as an ordinary <note>, sometimes marked
// measure="yes", sometimes only drawn to the length the time signature
// states, so which rests are the measure's is read here from what the note
// states and where it stands in its voice.

import {
  compareFractions,
  divideFractions,
  fraction,
  isZero,
  multiplyFractions,
} from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { NoteValue, TimeSignature } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import type { ElementReader } from '../shared/element.js'
import { attribute, children, descendants, readWholeElement } from '../../xml/tree.js'
import {
  describeLength,
  describeValue,
  lengthOf,
  noteLength,
  noteValueOf,
} from '../shared/duration.js'
import { readFermata, statesNoStem, writtenMarks } from '../notation/marks.js'
import type { NoteStatement, RestNote, VoicedNote } from './noteStatement.js'
import { readCountedRatio } from './noteTuplets.js'
import { lengthOfTime } from '../part/partSignatures.js'
import { measureLength } from '../part/state.js'
import type { PartState } from '../part/state.js'
import { statesSlurEnd, stopsFirst } from './tiesAndSlurs.js'
import type { MeasureBuilder } from '../measure/voices.js'
import { measuredValue, reportDurationMismatch } from './writtenValues.js'
import type { NoteScale } from './writtenValues.js'
import type { MeasureContext, ReadingContext } from '../shared/readingContext.js'

/**
 * How a <note> stands against its voice's measure.
 *
 * - `ordinary`: it is not the measure's rest.
 * - `candidate`: it may be the measure's rest, and is held as an ordinary rest
 *   until the voice is whole. MeasureBuilder.finish settles it. It carries the
 *   written value and the length that disagree, for the reading where it stays
 *   an ordinary rest.
 * - `fills`: it is the measure's rest as it stands.
 */
export type RestReading =
  | { kind: 'ordinary' }
  | {
      kind: 'candidate'
      /** The <rest> of the note. */
      rest: XmlElement
      written: NoteValue
      duration: Fraction
      /** The time signature in force, where the rest is longer than it says. */
      longerThan: TimeSignature | undefined
    }
  | {
      kind: 'fills'
      /** The <rest> of the note. */
      rest: XmlElement
      /**
       * The value the rest is written as where it stays an event, and nothing
       * where no note value can write it: an irregular measure can rest for a
       * length no value states.
       */
      eventValue: NoteValue | undefined
      /**
       * Whether the rest can stay an event to keep what only an event holds:
       * a note value writes it, and the voice rests its measure no other way.
       * A second rest filling the measure is refused whatever it carries.
       */
      canStayEvent: boolean
      /**
       * Whether it carries something only an event holds, other than a
       * marking or a stem, which are read where the event is built. MNX's rest
       * on the sequence has no room for a lyric, and no id for a slur to start
       * or end on.
       */
      needsEvent: boolean
      /**
       * How long the rest lasts, where no note value can write that length and
       * that is what makes it the measure's rest.
       */
      unwritableLength: Fraction | undefined
      /** The time signature in force, where the rest is longer than it says. */
      longerThan: TimeSignature | undefined
      /** Whether the source marks the rest as the measure's. */
      marked: boolean
    }

export type FillsMeasure = Extract<RestReading, { kind: 'fills' }>
export type MeasureRestCandidate = Extract<RestReading, { kind: 'candidate' }>

/** Reads how a <note> stands against its voice's measure, as a rest. */
export function readRest(note: RestNote, state: PartState, builder: MeasureBuilder): RestReading {
  const { element, grace, written, duration, voice } = note
  // A grace note takes none of the measure's time, so a grace rest is never
  // the measure's rest, whatever it states.
  const rest = grace ? undefined : note.rest

  const measure = measureLength(state)
  const lastsTheMeasure =
    duration !== undefined &&
    !state.divisions?.assumed &&
    measure !== undefined &&
    compareFractions(duration, measure) === 0

  // A rest marked as filling the measure has no length of its own: MNX states
  // it on the sequence, and the time signature sets the measure's length. Some
  // exporters leave measure="yes" off, so a rest with no written value lasting
  // the whole measure is read the same way. In an irregular measure that
  // length may have no note value.
  const drawnToTheMeasure =
    rest !== undefined &&
    written === undefined &&
    lastsTheMeasure &&
    // A rest reached after the voice has sounded fills what is left of the
    // measure. Exporters write one as a filler behind a note that overruns the
    // barline, and it is an ordinary rest.
    builder.opensMeasure(voice)

  // The mark on a grace rest is left unread and reported.
  const markedAsTheMeasure = rest !== undefined && attribute(rest, 'measure') === 'yes'

  const soundsFirst = builder.hasSoundedNothing(voice) && builder.atMeasureStart()

  // This rest has no written value and opens its voice. It is not marked as the
  // measure's rest, is not drawn to the time signature's length, and lasts a
  // time no note value can write. It is that voice's silence through the
  // measure, and MNX's rest on the sequence is the only place for it. Chant
  // editions written senza misura rest whole parts this way, and so do hidden
  // parts in early-music engravings: one bare rest per measure, in a bar longer
  // than the time signature says. A rest a note value can write stays that
  // event. The value tested is the one an open tuplet would draw the rest as,
  // as measuredValue does. Grace notes before it take none of the measure's
  // time, so the rest still opens the voice.
  const unwritableLength =
    !markedAsTheMeasure &&
    !drawnToTheMeasure &&
    rest !== undefined &&
    written === undefined &&
    duration !== undefined &&
    !state.divisions?.assumed &&
    noteValueOf(divideFractions(duration, voice.noteFactor())) === undefined &&
    soundsFirst
      ? duration
      : undefined

  // A part with no time signature of its own is held to the score's, which its
  // source never says. A rest with no written value can last longer than that
  // where the parts disagree, or where the measure is unmetered. It is the
  // voice's silence through the measure, as a length no note value writes is,
  // whatever the measure's length is in the score. A rest marked as the
  // measure's lasts the measure in any part, whatever length and value it states.
  const { time } = state
  const longerThan =
    rest !== undefined &&
    (markedAsTheMeasure || (written === undefined && state.ownTime === undefined)) &&
    duration !== undefined &&
    time !== undefined &&
    !state.divisions?.assumed &&
    compareFractions(duration, lengthOfTime(time)) > 0 &&
    !builder.restsTheMeasure(voice) &&
    soundsFirst
      ? time
      : undefined

  // A slur only passing over the rest needs no target. The checks read the
  // element directly so that an unkept lyric or slur stays unread and
  // reported.
  const carriesLyric = element.element.children.some((c) => c.name === 'lyric')
  const carriesSlurEnd = statesSlurEnd(element.element)
  const lasts = longerThan ? measure : duration
  const eventValue =
    written ?? (lasts !== undefined && !state.divisions?.assumed ? noteValueOf(lasts) : undefined)

  // A rest the source marks as the measure's is the measure's rest only where
  // it is the whole of its voice. Early-music editions bar their parts at
  // different lengths and pad a voice with a marked whole rest, before or
  // after its notes. Where the source states the rest's written value, the
  // rest can stand as an ordinary event, so the reading is settled once the
  // voice is whole. Without that value there is no event to fall back to, and
  // the mark is taken as written.
  const markedCandidate =
    markedAsTheMeasure &&
    written !== undefined &&
    duration !== undefined &&
    !carriesSlurEnd &&
    !builder.restsTheMeasure(voice)

  const fillsMeasure =
    rest !== undefined &&
    ((markedAsTheMeasure && !markedCandidate) ||
      drawnToTheMeasure ||
      unwritableLength !== undefined ||
      (longerThan !== undefined && !markedAsTheMeasure))

  // A bar of silence is drawn with a whole rest whatever the meter, so a rest
  // opening a voice can state a written value shorter than the measure it
  // fills. Where measure="yes" is left off, reading that value as the length
  // leaves the measure short. A rest lasting the whole measure can stand
  // beside other notes, so the reading is settled once the voice is whole.
  // Anything the rest carries that only an event can hold keeps it an event.
  const isCandidate =
    rest !== undefined &&
    written !== undefined &&
    duration !== undefined &&
    (markedCandidate ||
      (lastsTheMeasure &&
        compareFractions(lengthOf(written), duration) !== 0 &&
        // A slur is paired only once the part is whole, so whether one reaches
        // this rest can be read here and nowhere later. What the event carries
        // is checked where the reading is settled.
        !carriesSlurEnd &&
        // A rest written over a rest that already fills the measure is never
        // the measure's rest.
        !builder.restsTheMeasure(voice) &&
        // A rest the voice has already sounded past cannot be the measure's
        // rest. Grace notes before it take none of the measure's time. Ruling
        // it out here, not when the measure is settled, keeps its report where
        // the rest stands.
        soundsFirst))

  if (fillsMeasure) {
    return {
      kind: 'fills',
      rest,
      eventValue,
      canStayEvent: eventValue !== undefined && !builder.restsTheMeasure(voice),
      needsEvent: carriesLyric || carriesSlurEnd,
      unwritableLength,
      longerThan,
      marked: markedAsTheMeasure,
    }
  }
  if (isCandidate) return { kind: 'candidate', rest, written, duration, longerThan }
  return { kind: 'ordinary' }
}

/** Reports the length of a rest MNX states on the sequence, which carries none. */
function reportRestLength(
  rest: XmlElement,
  lasts: Fraction,
  where: string,
  context: ReadingContext,
): void {
  context.report(
    'unrepresentable:rest-length',
    `A rest lasting ${describeLength(lasts)} is the whole of its voice in ${where}` +
      'MNX states such a rest on the sequence, which carries no length, so the ' +
      'length is not converted.',
    rest,
  )
}

/**
 * Whether the rest fills the measure only where nothing follows it in its voice.
 * A note value writes how long it lasts, so with more after it the source can
 * mean a longer measure. A rest marked as the measure's fills it whatever follows.
 */
export function restsAlone({ longerThan, unwritableLength, marked }: FillsMeasure): boolean {
  return longerThan !== undefined && unwritableLength === undefined && !marked
}

const longerThanMeasure = ({ count, unit }: TimeSignature): string =>
  `this measure, and is longer than the ${String(count)}/${String(unit)} in force. `

/**
 * Reports the length of a rest longer than the time signature in force, where
 * it is written as an event or a space of the measure's length.
 */
export function reportCutRest(
  { rest, longerThan }: Pick<FillsMeasure, 'rest' | 'longerThan'>,
  duration: Fraction | undefined,
  context: ReadingContext,
): void {
  if (!longerThan || !duration) return
  context.report(
    'unrepresentable:rest-length',
    `A rest lasting ${describeLength(duration)} is the whole of its voice in ` +
      `${longerThanMeasure(longerThan)}MNX treats a measure that runs past its time ` +
      'signature as an error, so the rest is converted as long as the measure.',
    rest,
  )
}

/**
 * A rest that fills the measure stands in no bracket. A start opens one, and
 * a rest inside a bracket stays an event, so the markers here are stops.
 */
export function reportMarkersOnMeasureRest(
  markers: readonly XmlElement[],
  context: ReadingContext,
): void {
  for (const marker of markers) {
    context.reportWhole(
      'unsupported:element',
      'A <tuplet> on a rest that fills the measure closes no bracket, and is not converted.',
      marker,
    )
  }
}

/**
 * How long a hidden rest lasts where it is the whole of its voice, or
 * `otherwise` where nothing says. A duration of zero, or one counted in
 * divisions the source never states, is no length to write a space of where
 * the time signature states one.
 */
export function silentLength<Otherwise extends Fraction | undefined>(
  duration: Fraction | undefined,
  state: PartState,
  otherwise: Otherwise,
): Fraction | Otherwise {
  const stated = duration && !isZero(duration) ? duration : undefined
  const measure = measureLength(state)
  return (state.divisions?.assumed ? (measure ?? stated) : (stated ?? measure)) ?? otherwise
}

/** Places a rest as its voice's rest through the measure. */
export function setMeasureRest(
  note: VoicedNote,
  fills: FillsMeasure,
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): void {
  const { element, eventNotations, voice, written, duration, staff, staffPosition } = note
  const enclosed = note.restEnclosure ? { enclosure: note.restEnclosure } : {}
  // A beam over a rest alone is not a beam, so a source stating one says
  // nothing this loses.
  element.skip('beam')
  if (!fills.canStayEvent) {
    const at = builder.position()
    reportCarriedByUnwritableRest(note, context, (type, slur) => {
      const number = attribute(slur, 'number') ?? '1'
      state.slurs.dropSlurEnd(type, number, voice.name, context.measureIndex, at, {
        context: context.location,
        element: slur,
      })
    })
  }

  const { eventValue: restValue, unwritableLength: unwritableRest, longerThan } = fills

  // A rest written as a space is not drawn, so its hiding is reported in the
  // other forms alone. Where the rest cannot stay an event, only its fermata is
  // converted, so only a hidden block holding that fermata is drawn anyway.
  const reportHidden = () => note.reportHidden(fills.canStayEvent ? undefined : 'fermata')

  // Where the source states no <duration>, the rest lasts the measure. A bar
  // of silence is drawn as a whole rest in any meter, so the written value is
  // what it lasts only where no time signature says how long the measure is.
  const stated = longerThan ? undefined : duration
  const lasts = stated ?? measureLength(state) ?? (written && lengthOf(written))
  const fermata = readFermata(eventNotations, context)
  builder.setFullMeasure(
    voice,
    {
      visualDuration: written,
      fermata,
      // MNX's full-measure rest carries a staffPosition too, so a display
      // height on one is placed there rather than lost.
      staffPosition,
      ...enclosed,
    },
    lasts,
    longerThan && duration,
    restsAlone(fills),
    staff,
    // What grace notes beside the rest write it as. A marking, a stem, a
    // lyric or a slur would have kept it an event already.
    restValue &&
      (() => ({
        kind: 'event',
        id: state.ids.nextEvent(),
        staff: undefined,
        value: restEventValue(restValue, lasts),
        slurs: [],
        lyrics: new Map(),
        stemDirection: undefined,
        markings: {},
        fermata,
        body: { kind: 'rest', staffPosition, ...enclosed },
      })),
    note.hidden && fermata === undefined
      ? silentLength(duration, state, written && lengthOf(written))
      : undefined,
    {
      // A tuplet or a tremolo open around the rest is refused, so nothing
      // scales its written value.
      event: () => {
        reportHidden()
        reportRestEventValue(element, written, lasts, false, context)
        reportCutRest(fills, duration, context)
      },
      sequence: () => {
        reportHidden()
        // MNX's rest filling the measure states no length, so how long the
        // source drew this one is not carried. Only a rest that reached here
        // on its own length reports it: one marked as the measure's, or drawn
        // to what the time signature states, says nothing MNX's measure does
        // not. A space written for the rest beside grace notes states the
        // length.
        if (unwritableRest) {
          reportRestLength(
            fills.rest,
            unwritableRest,
            state.time === undefined
              ? 'a measure written with no time signature. '
              : 'this measure, and no note value can write that length. ',
            context,
          )
        } else if (longerThan && duration && !fills.marked) {
          reportRestLength(fills.rest, duration, longerThanMeasure(longerThan), context)
        }
      },
      space: () => {
        context.report(
          'unrepresentable:grace-beside-rest',
          'A grace note stands beside a rest that fills the measure, and no note value ' +
            'can write that rest as an event. MNX states such a rest on a sequence that ' +
            'holds nothing, so the rest is converted as a space of its length. The rest ' +
            'is not drawn, nor a fermata, a position or parentheses stated on it.',
          fills.rest,
        )
        reportCutRest(fills, duration, context)
      },
    },
    context.path,
    element.line,
  )
}

/**
 * The value a rest filling the measure is written as where it stays an event:
 * the value it lasts, which is what an MNX event is drawn as. Where no note
 * value writes that length, the value it is drawn as.
 */
export function restEventValue<Drawn extends NoteValue | undefined>(
  drawn: Drawn,
  lasts: Fraction | undefined,
): NoteValue | Drawn {
  return (lasts && noteValueOf(lasts)) ?? drawn
}

/**
 * A bar of silence is drawn as a whole rest in any meter, so a rest filling
 * the measure can be drawn as a value other than the one it lasts. Kept as an
 * event, it is written as the value it lasts, and the value it is drawn as is
 * lost, unless it is `undrawn`. Where no note value writes its length, the
 * drawn value is written, and its length is what is lost.
 */
export function reportRestEventValue(
  element: ElementReader,
  written: NoteValue | undefined,
  lasts: Fraction | undefined,
  undrawn: boolean,
  context: ReadingContext,
): void {
  if (written === undefined || lasts === undefined) return
  const value = noteValueOf(lasts) ?? written
  if (value === written) {
    const scale = { factor: fraction(1), by: undefined }
    reportDurationMismatch(element, written, lasts, scale, context)
    return
  }
  if (undrawn || compareFractions(lengthOf(value), lengthOf(written)) === 0) return
  context.report(
    'unrepresentable:rest-value',
    `A rest is drawn as ${describeValue(written)} but lasts ${describeValue(value)}, and ` +
      'stays an event. An MNX event is drawn as the value it lasts, so the rest is ' +
      `converted as ${describeValue(value)}, and the value it is drawn as is not.`,
    element.element,
  )
}

/**
 * Reports what only an event holds on a rest no note value writes as one.
 * MNX states that rest on the sequence, or as a space beside grace notes,
 * and neither carries a stem, a mark, a slur end or a lyric.
 */
function reportCarriedByUnwritableRest(
  note: NoteStatement,
  context: ReadingContext,
  dropSlurEnd: (type: 'start' | 'stop', slur: XmlElement) => void,
): void {
  const marks = [...writtenMarks(note.eventNotations, context)].flatMap(
    ({ marking, found, block, notations }) => {
      block.read(found)
      // A mark MNX cannot state was reported as it was read.
      if (marking === undefined) return []
      return [[found, attribute(notations.element, 'print-object') !== 'no'] as const]
    },
  )
  reportCarriedByRest(note, marks, dropSlurEnd, (found) => {
    context.report(
      'unrepresentable:element',
      `A <${found.name}> on a rest that fills the measure is not converted. No note value ` +
        'writes the rest as an event, and neither the rest MNX states on the sequence nor a ' +
        'space written for it carries one.',
      found,
    )
  })
}

/**
 * Drops a rest that adds nothing to its voice's measure: one written over the
 * voice's rest through the measure, or one that repeats the rests before it
 * (see RepeatedRests). The rest and each notation it
 * carries are reported. The cursor moves past the rest, where the source
 * stood it, but a repeated rest does not make the measure longer.
 */
export function dropRedundantRest(
  note: VoicedNote,
  rest: XmlElement,
  over: 'measure rest' | 'rests before',
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): void {
  const { element, eventNotations, voice, duration, written } = note
  // The voice rests the measure, so no bracket is open around the rest, and a
  // ratio on it scales it alone. One counting no note value scales nothing.
  const ratio = element.child('time-modification')
  const rated = ratio && readCountedRatio(ratio, element, context.path)
  const scale: NoteScale = rated
    ? { factor: fraction(rated.outer.multiple, rated.inner.multiple), by: 'tuplet' }
    : { factor: fraction(1), by: undefined }
  if (written && duration) {
    reportDurationMismatch(element, written, duration, scale, context)
  }
  const lasts =
    noteLength(duration, undefined, written, scale.factor) ??
    multiplyFractions(
      lengthOf(measuredValue(element, duration, scale, state, context.path)),
      scale.factor,
    )

  const description =
    over === 'measure rest'
      ? 'written over a rest that already fills the measure'
      : 'repeating the rests before it in the first measure of a multi-measure rest'
  context.report(
    'redundant:rest',
    over === 'measure rest'
      ? 'A rest is written over a rest that already fills the measure in the same voice. ' +
          'The measure rest is the one converted.'
      : 'A rest with no <type> lasts as long as the rests before it in its voice, in the ' +
          'first measure of a multi-measure rest. It writes the measure a second time, and ' +
          'is not converted.',
    rest,
  )
  // A beam over a rest alone is not a beam, so a source stating one says
  // nothing this loses.
  element.skip('beam')
  const notations = eventNotations.map(({ found, block, notations }) => {
    block.read(found)
    return [found, attribute(notations.element, 'print-object') !== 'no'] as const
  })
  const at = builder.position()
  reportCarriedByRest(
    note,
    notations,
    (type, slur) => {
      const number = attribute(slur, 'number') ?? '1'
      state.slurs.dropSlurEnd(type, number, voice.name, context.measureIndex, at, {
        context: context.location,
        element: slur,
      })
    },
    (found) => {
      context.report(
        'redundant:rest',
        `A <${found.name}> on a rest ${description} is not converted.`,
        found,
      )
    },
  )
  const notehead = element.child('notehead')
  if (note.restEnclosure && notehead) {
    context.report(
      'redundant:rest',
      `The parentheses around a rest ${description} are not converted.`,
      notehead,
      'parentheses',
    )
  }
  if (!note.hidden) builder.drawHiddenRests(voice)
  if (over === 'measure rest') builder.passOver(lasts)
  else builder.passOverRepeat(lasts)
}

/**
 * Reports, through `report`, what a rest carries and loses: the `notations`
 * given, its stem, its slur ends and its lyrics. Each comes with whether the
 * source draws it, and what the source does not draw loses nothing drawn, so
 * it is read and not reported.
 */
function reportCarriedByRest(
  { element, notations, hidden }: NoteStatement,
  carriedNotations: readonly (readonly [XmlElement, boolean])[],
  dropSlurEnd: (type: 'start' | 'stop', slur: XmlElement) => void,
  report: (found: XmlElement) => void,
): void {
  // A slur passing over the rest needs nothing of it. A slur end in a hidden
  // block still closes or opens its slur, so its loss reaches the other end.
  const slurEnds = notations.flatMap((block) =>
    children(block.element, 'slur').filter((slur) => {
      const type = attribute(slur, 'type')
      if (type !== 'start' && type !== 'stop') return false
      block.read(slur)
      return true
    }),
  )
  for (const slur of stopsFirst(slurEnds)) {
    dropSlurEnd(attribute(slur, 'type') === 'stop' ? 'stop' : 'start', slur)
  }
  // A note has at most one <stem>. A hidden rest draws none it states.
  const stem = element.child('stem')
  // Each element the rest carries, and whether the source draws it.
  const carried = new Map<XmlElement | undefined, boolean>([
    [stem, !hidden && stem !== undefined && !statesNoStem(stem)],
    ...carriedNotations,
    ...slurEnds.map((slur) => [slur, true] as const),
    ...element.children('lyric').map((lyric) => [lyric, true] as const),
  ])
  for (const found of descendants(element.element)) {
    const drawn = carried.get(found)
    if (drawn === undefined) continue
    // Reading it, or the one warning, accounts for the element whole.
    readWholeElement(found)
    if (drawn) report(found)
  }
}
