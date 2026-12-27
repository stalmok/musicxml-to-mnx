// Settling how a voice's measure rest is written once the measure is whole: on
// the sequence, as an event, or as a space.

import { MusicXMLError } from '../../errors.js'
import type { DocumentPath } from '../../errors.js'
import { compareFractions, fraction, subtractFractions } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type {
  Event,
  EventRest,
  FullMeasureRest,
  NoteValue,
  SequenceItem,
  Space,
} from '../../model/score.js'
import type { LineBeams } from '../notation/beams.js'
import type { ReadEvent } from '../shared/unfinished.js'

/**
 * How a voice's measure rest is written, settled once the measure is whole:
 * on the sequence, which then holds nothing else, as an event, as a space
 * where no note value writes the rest, or as the silence of a rest the source
 * hides, which is a space that loses nothing drawn.
 */
export type MeasureRestForm = 'sequence' | 'event' | 'space' | 'silence'

/** What a measure rest loses in each form it can take. */
export type MeasureRestReports = Partial<Record<MeasureRestForm, () => void>>

/**
 * A rest that fills its voice's measure, or may, until MeasureBuilder.finish
 * settles how it is written.
 *
 * - `candidate`: an ordinary rest that is the measure's rest only where it
 *   turns out to be the whole of its voice. It stays the event it was read
 *   as, or the sequence states it.
 * - `fills`: the rest fills the measure as read, and the voice holds nothing
 *   beside it but grace notes and silence. It stands in the content as a space of its
 *   length, where one is known, and takes any form.
 * - `fills-as-event`: the rest fills the measure as read and carries what
 *   only an event holds, so it stays the event it was read as.
 */
export type MeasureRest =
  | { readonly origin: 'fills-as-event'; readonly alone: boolean }
  | {
      readonly origin: 'candidate'
      /** The event it was read as, written as the value it lasts. */
      readonly event: Event
      readonly body: EventRest
      /** The value the source draws it as, which the sequence states. */
      readonly drawn: NoteValue
      /** Whether a melisma line can end at it, which needs the id only an event has. */
      readonly endsLine: boolean
      /**
       * Cuts the event to the length of the measure, where the source states a
       * longer one.
       */
      readonly cut: (() => void) | undefined
      /** Reports what it loses where it stays an event. */
      readonly reportEvent: () => void
    }
  | {
      readonly origin: 'fills'
      /** Whether it fills the measure only where nothing follows it. */
      readonly alone: boolean
      readonly onSequence: FullMeasureRest
      readonly space: Space | undefined
      /** The event a note value writes the rest as, where one does. */
      readonly asEvent: (() => ReadEvent) | undefined
      readonly at: Fraction
      /** The rest's entry in `placed`, which names its staff. */
      readonly placed: { event: ReadEvent | undefined; staff: number | undefined }
      /**
       * How long the rest lasts where nothing is drawn for it: the source
       * hides it, and it carries no fermata. Unset for any other rest, and
       * where a drawn rest written over it is dropped.
       */
      silence: Fraction | undefined
      readonly reports: MeasureRestReports
      readonly path: DocumentPath
      readonly line: number
    }

/** A rest that is its voice's measure rest only where it is the whole of the voice. */
export type CandidateRest = Extract<MeasureRest, { origin: 'candidate' }>

/** A voice's own item list, which the tuplet tracker holds. */
interface VoiceContent {
  content(): readonly SequenceItem[]
  clear(): void
  replace(item: SequenceItem, by: SequenceItem): void
}

/** What a voice's sequence holds that its measure rest is settled against. */
export interface RestingVoice {
  readonly tuplets: VoiceContent
  readonly beams: LineBeams
  measureRest: MeasureRest | undefined
  fullMeasure: FullMeasureRest | undefined
  readonly spent: Map<SequenceItem, Fraction>
}

/** States the rest on the sequence, which then holds nothing else. */
function stateOnSequence(voice: RestingVoice, rest: FullMeasureRest): void {
  voice.tuplets.clear()
  voice.fullMeasure = rest
}

/**
 * Settles how a rest filling the measure as read is written, and hands back
 * the form it takes.
 *
 * MNX states a measure rest on a sequence that holds nothing else. Grace
 * notes beside the rest have nowhere to stand there, so the rest is written
 * as the event a note value writes it as, or as a space of its length where
 * none can. Which side of the rest the grace notes are written on says
 * nothing about the music, so both orders are written alike.
 *
 * A hidden rest is a space whatever stands beside it. MNX's rest on the
 * sequence states no length and a space does, so the space runs no further
 * than `bound`, the length no measure may run past.
 */
export function settleFillingRest(
  voice: RestingVoice,
  rest: Extract<MeasureRest, { origin: 'fills' }>,
  bound: Fraction | undefined,
): MeasureRestForm {
  if (rest.silence && rest.space) {
    const duration = withinBound(rest.silence, rest.at, bound)
    if (duration) {
      voice.tuplets.replace(rest.space, { kind: 'space', duration })
      return 'silence'
    }
  }
  // Anything in the content but a space is a grace note.
  if (voice.tuplets.content().every((item) => item.kind === 'space')) {
    stateOnSequence(voice, rest.onSequence)
    return 'sequence'
  }
  const { space, asEvent } = rest
  if (!space) {
    throw new MusicXMLError(
      'A grace note stands beside a rest that fills the measure, and neither a note ' +
        'value nor a length says how long that rest lasts.',
      { path: rest.path, line: rest.line },
    )
  }
  if (!asEvent) return 'space'

  const event = asEvent()
  voice.tuplets.replace(space, event)
  voice.spent.set(event, space.duration)
  rest.placed.event = event
  return 'event'
}

/**
 * How much of `length` fits from `at` to `bound`, or nothing where none does.
 * All of it does where there is no bound.
 */
function withinBound(
  length: Fraction,
  at: Fraction,
  bound: Fraction | undefined,
): Fraction | undefined {
  if (!bound) return length
  const room = subtractFractions(bound, at)
  if (compareFractions(room, fraction(0)) <= 0) return undefined
  return compareFractions(length, room) > 0 ? room : length
}

/**
 * Reads a rest that is the whole of its voice as that voice's measure rest,
 * the brackets being written, and reports what it loses where it stays an event.
 *
 * A bar of silence is drawn with a whole rest whatever the meter says, so a
 * 3/2 measure rests with a whole rest lasting a dotted whole. Where the
 * exporter leaves measure="yes" off, taking the written value as the rest's
 * length leaves the measure short. MNX has the full-measure rest's
 * visualDuration for this: the rest lasts the measure, and the value drawn
 * is stated beside it. Such a rest is not the measure's rest wherever it
 * stands: sources write one beside other notes, and the voice has to be
 * whole before the two can be told apart.
 *
 * The sequence carries no marking, no stem, no beam and no roll, and has
 * no id for a slur or a lyric to reach, so anything reaching the rest keeps
 * it an event.
 */
export function settleCandidateRest(
  voice: RestingVoice,
  rest: CandidateRest,
  /** Whether a roll or a bracket marks the rest. */
  marked: boolean,
): void {
  const { event } = rest
  const reached =
    voice.beams.carriesAny() ||
    event.stemDirection !== undefined ||
    event.lyrics.size > 0 ||
    Object.keys(event.markings).length > 0 ||
    rest.endsLine ||
    marked
  const content = voice.tuplets.content()
  if (reached || content.length !== 1 || content[0] !== event) {
    // Grace notes take none of the measure's time. With anything else beside
    // the rest, the measure is as long as the source writes it.
    if (content.every((item) => item === event || item.kind === 'grace')) rest.cut?.()
    rest.reportEvent()
    return
  }
  // The rest is the whole of the voice, so the staff it named stays as
  // the sequence's own. Its entry keeps naming the event it came from,
  // which nothing writes once the content is empty.
  stateOnSequence(voice, {
    visualDuration: rest.drawn,
    fermata: event.fermata,
    staffPosition: rest.body.staffPosition,
    ...(rest.body.enclosure ? { enclosure: rest.body.enclosure } : {}),
  })
}
