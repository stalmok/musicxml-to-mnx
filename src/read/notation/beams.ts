// Turning MusicXML's per-note beam markings into MNX's tree of beams.
//
// MusicXML puts the beams on the notes. Each note says, for every beam level
// it carries, whether a beam begins, continues or ends there, where level 1
// is the eighth-note beam, level 2 the sixteenth, and so on. A note beamed to
// only one neighbour carries a hook instead, pointing forward or back.
//
// MNX states it as a tree over the measure: an outer beam listing the events
// it runs over, nested beams for the secondary levels, and a beam of one event
// with a direction for a hook.

import { isZero } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type { Beam, NoteValueBase } from '../../model/score.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, trimmedText } from '../../xml/tree.js'
import type { WarningCollector, WrittenAt } from '../shared/collector.js'
import type { ElementReader } from '../shared/element.js'
import { parseWholeNumber } from '../shared/numbers.js'
import { attributeLoss } from '../shared/unrepresentable.js'
import { entriesOf, recogniser } from '../shared/tables.js'
import type { ReadingContext } from '../shared/readingContext.js'

/** MusicXML's beam-value: what the beam at a level does at a note. */
export type BeamValue = 'begin' | 'continue' | 'end' | 'forward hook' | 'backward hook'

export const isBeamValue = recogniser<BeamValue>({
  begin: true,
  continue: true,
  end: true,
  'forward hook': true,
  'backward hook': true,
})

/** What one <beam> says the beam at its level does at this event. */
export interface BeamMarker {
  /**
   * Nothing where the text is not one MusicXML defines. The beam at its level
   * then stops before the event, as at an event with no marker there.
   */
  kind: BeamValue | undefined
  written: WrittenAt
}

/** What one event says about the beams it carries, by level. */
export interface BeamedEvent {
  id: string
  markers: ReadonlyMap<number, BeamMarker>
  /**
   * Set where the event opens the measure with a primary continue or end, in
   * a voice whose primary beam the measure before left open. `line` names
   * the line whose beam it carries on, as the part's lines key it, or
   * nothing where it finds no beam to join. Never set for a grace note,
   * whose beams stay in its group.
   */
  continuesFrom: { line: string | undefined } | undefined
  /**
   * How many beams the note's value calls for: an eighth one, a 16th two. An
   * inner beam that closes on this event alone is kept only up to this level.
   */
  beamCount: number
}

// How many beams each note value is drawn with. A Record, so a note value
// added to the model does not compile until it is added here.
const BEAM_COUNTS: Record<NoteValueBase, number> = {
  maxima: 0,
  longa: 0,
  breve: 0,
  whole: 0,
  half: 0,
  quarter: 0,
  eighth: 1,
  '16th': 2,
  '32nd': 3,
  '64th': 4,
  '128th': 5,
  '256th': 6,
  '512th': 7,
  '1024th': 8,
}

/** How many beams a note of this value carries. Zero for a quarter or longer. */
export function beamCountForValue(base: NoteValueBase): number {
  return BEAM_COUNTS[base]
}

// The table read the other way round, for a note whose beams are the only
// sign of its value. Only beamed values are in it, so each count names one
// value.
const VALUE_FOR_BEAMS = new Map<number, NoteValueBase>(
  entriesOf(BEAM_COUNTS)
    .filter(([, count]) => count > 0)
    .map(([base, count]) => [count, base]),
)

/** The value drawn with `count` beams: one beam is an eighth, two a 16th. */
export function valueForBeamCount(count: number): NoteValueBase | undefined {
  return VALUE_FOR_BEAMS.get(count)
}

// A stem carries at most eight beams, so a level past that draws nothing.
export const MOST_BEAM_LEVELS = 8

const HOOK_DIRECTIONS = new Map<BeamValue, 'left' | 'right'>([
  ['forward hook', 'right'],
  ['backward hook', 'left'],
])

/** One line of a voice's beam markers over a measure. */
export interface BeamedRun {
  /**
   * The line, as the part's lines key it. Nothing for a grace group, which
   * beams within itself, or for a line the measure does not state.
   */
  line: string | undefined
  events: readonly BeamedEvent[]
  /** Whether the line's last event leaves its primary beam open at the barline. */
  openAtBarline: boolean
  /** Whether the first of the events opens the measure. */
  opensMeasure: boolean
  /** Whether the last of the events is the line's last. */
  closesMeasure: boolean
}

/**
 * What one line of a measure says about its beams: its events' markers, read
 * once the measure is whole, and the primary beam it carries on or leaves
 * open at a barline, which the part matches its lines by.
 */
export class LineBeams {
  /** What each event said about its beams, in the order they were read. */
  readonly #events: BeamedEvent[] = []
  /**
   * The same for the grace notes, kept apart from the rest. A grace group
   * beams within itself, so its markers have to be read as their own run: a
   * group sitting between two beamed notes would otherwise open a beam in the
   * middle of theirs and leave the outer one with no end to close it.
   */
  #graceRuns: BeamedEvent[][] = []
  /**
   * The event the line opens the measure with where it is a primary continue
   * or end, and the staff it is on.
   */
  #carrying: { event: BeamedEvent; staff: number | undefined } | undefined
  /** Whether the first event of the line's own run opens the measure. */
  #opensMeasure = false

  /**
   * Records what an event said about the beams it carries. `start` is where
   * the event begins in the measure, `staff` the staff the line's last event
   * named, and `graceRun` the run of a grace note's group.
   */
  add(
    id: string,
    markers: ReadonlyMap<number, BeamMarker>,
    beamCount: number,
    start: Fraction,
    staff: number | undefined,
    graceRun: BeamedEvent[] | undefined,
  ): void {
    if (markers.size === 0) return
    const event: BeamedEvent = { id, markers, beamCount, continuesFrom: undefined }
    if (!graceRun && this.#events.length === 0) this.#opensMeasure = isZero(start)
    ;(graceRun ?? this.#events).push(event)
    const kind = markers.get(1)?.kind
    if (!graceRun && isZero(start) && (kind === 'continue' || kind === 'end')) {
      this.#carrying = { event, staff }
    }
  }

  /** Starts the run of a new grace group. */
  graceRun(): BeamedEvent[] {
    const run: BeamedEvent[] = []
    this.#graceRuns.push(run)
    return run
  }

  /** Moves a grace group's run to the line its group moves to. */
  moveGraceRun(run: BeamedEvent[], to: LineBeams): void {
    this.#graceRuns = this.#graceRuns.filter((one) => one !== run)
    to.#graceRuns.push(run)
  }

  /** Whether any event of the line but a grace note carries a beam. */
  carriesAny(): boolean {
    return this.#events.length > 0
  }

  /** The staff of the event that opens the line with a primary continue or end. */
  carriesOn(): { staff: number | undefined } | undefined {
    return this.#carrying && { staff: this.#carrying.staff }
  }

  /** Joins the primary beam the line opens with to the line `from` names. */
  continueFrom(from: { line: string | undefined }): void {
    if (this.#carrying) this.#carrying.event.continuesFrom = from
  }

  /**
   * Whether the line's last event, `last`, begins or continues a primary
   * beam, which the source then carries on over the barline or leaves open.
   * An event with no primary marker, or no beam at all, closes the primary
   * beam.
   */
  leavesOpen(last: string | undefined): boolean {
    const beamed = this.#events.at(-1)
    const kind = beamed?.markers.get(1)?.kind
    return last === beamed?.id && (kind === 'begin' || kind === 'continue')
  }

  /** The line's own run, as the part's lines key it. */
  run(line: string | undefined, last: string | undefined): BeamedRun {
    return {
      line,
      events: this.#events,
      openAtBarline: this.leavesOpen(last),
      opensMeasure: this.#opensMeasure,
      closesMeasure: last === this.#events.at(-1)?.id,
    }
  }

  /** The run of each grace group, which no line carries on. */
  graceRuns(): BeamedRun[] {
    return this.#graceRuns.map((events) => ({
      line: undefined,
      events,
      openAtBarline: false,
      opensMeasure: false,
      closesMeasure: false,
    }))
  }
}

/** A primary beam left open at a barline, waiting for the next measure. */
interface OpenBeam {
  /** Its events so far, from the measure it starts in on. */
  events: readonly BeamedEvent[]
  /** The beams of the measure it starts in, which is where MNX states it. */
  home: Beam[]
  /** The beam as stated so far, where it holds more than one event. */
  stated: Beam | undefined
}

/**
 * The primary beams a part leaves open at its barlines, by line.
 *
 * A beam crossing the barline shows as a continue or end on the event that
 * opens the measure, in a voice whose beam the measure before left open.
 * MNX states such a beam on the measure it starts in, listing the events of
 * every measure it runs over. An open beam is stated as it stands, since a
 * source may leave the barline to close it, and replaced by the joined beam
 * where the next measure carries it on.
 */
export class OpenBeams {
  #open = new Map<string, OpenBeam>()
  /**
   * The events and the beams of each line whose last event is beamed. An inner
   * beam can cross the barline where the primary beam stops there.
   */
  #before = new Map<string, { events: readonly BeamedEvent[]; beams: readonly Beam[] }>()
  /**
   * The markers that begin the inner beams reported so far. An open beam is
   * read again with the measure that carries it on.
   */
  readonly #reported = new Set<BeamMarker>()

  /**
   * The beams of one measure, outermost first, less any it joins to an earlier
   * measure. Reports each inner beam that runs past the beams around it.
   */
  measure(runs: readonly BeamedRun[], warnings: WarningCollector): Beam[] {
    const carried = this.#open
    this.#open = new Map()
    const linesBefore = this.#before
    this.#before = new Map()
    const beams: Beam[] = []
    for (const { line, events, openAtBarline, opensMeasure, closesMeasure } of runs) {
      const joins = events[0]?.continuesFrom?.line
      const from = joins === undefined ? undefined : carried.get(joins)
      const whole = from ? [...from.events, ...events] : events
      const { beams: built, trailing } = beamRuns(whole, 1)
      const before = from || line === undefined || !opensMeasure ? undefined : linesBefore.get(line)
      if (before) {
        this.#reportUnnested([...before.events, ...events], [...before.beams, ...built], warnings)
      } else {
        this.#reportUnnested(whole, built, warnings)
      }
      if (line !== undefined && closesMeasure) {
        this.#before.set(line, { events: whole, beams: built })
      }
      for (const beam of built) {
        if (from && beam.events[0] === from.events[0]?.id) restate(from, beam)
        else beams.push(beam)
      }
      if (line !== undefined && openAtBarline && trailing) {
        const joined = from !== undefined && trailing.run[0] === from.events[0]
        this.#open.set(line, {
          events: trailing.run,
          home: joined ? from.home : beams,
          stated: trailing.beam,
        })
      }
    }
    return beams
  }

  #reportUnnested(
    events: readonly BeamedEvent[],
    beams: readonly Beam[],
    warnings: WarningCollector,
  ): void {
    for (const { begin, level, count } of unnestedBeams(events, beams)) {
      if (this.#reported.has(begin)) continue
      this.#reported.add(begin)
      warnings.add(
        'unrepresentable:element',
        `A beam at level ${String(level)} runs over ${String(count)} notes, and the beams at the ` +
          'lower levels do not all do so. MNX states a beam only inside the one at the level ' +
          'before it, so it cannot be expressed over those notes.',
        begin.written.context,
        begin.written.element,
      )
    }
  }
}

/** An inner beam over notes the beams around it do not all run over. */
interface UnnestedBeam {
  /** The marker that begins it. */
  begin: BeamMarker
  level: number
  /** How many events it runs over. */
  count: number
}

/**
 * The inner beams the markers of a line state and `beams`, the line's beams,
 * do not hold whole. MNX nests each beam in the one at the level before it,
 * so an inner beam is cut where an outer one stops, and left out where there
 * is none. One over a single event is not among them: see beamRuns.
 */
function unnestedBeams(events: readonly BeamedEvent[], beams: readonly Beam[]): UnnestedBeam[] {
  const deepest = events.reduce((most, { markers }) => Math.max(most, ...markers.keys()), 0)
  const unnested: UnnestedBeam[] = []
  const markers = new Map(events.map((event) => [event.id, event.markers]))
  let outer = beams
  for (let level = 2; level <= deepest; level++) {
    outer = outer.flatMap((beam) => beam.beams)
    // An event is in one beam at each level.
    const held = new Map(outer.flatMap((beam) => beam.events.map((id) => [id, beam])))
    for (const { events: run } of beamRuns(events, level).beams) {
      const [first] = run
      const begin = first === undefined ? undefined : markers.get(first)?.get(level)
      if (first === undefined || begin === undefined || run.length < 2) continue
      const beam = held.get(first)
      if (beam && run.every((id) => held.get(id) === beam)) continue
      unnested.push({ begin, level, count: run.length })
    }
  }
  return unnested
}

/** States the joined beam in place of the open beam it carries on. */
function restate(open: OpenBeam, beam: Beam): void {
  const at = open.stated === undefined ? -1 : open.home.indexOf(open.stated)
  if (at < 0) open.home.push(beam)
  else open.home[at] = beam
}

/**
 * The beams over one measure of one voice, outermost first.
 *
 * A run at a given level starts where a beam begins and closes where it ends.
 * A run the measure never closes is kept, since a source may leave the
 * barline to close it. A primary run over one event is dropped, because a
 * beam over a single note is a flag.
 */
export function buildBeams(events: readonly BeamedEvent[]): Beam[] {
  return beamRuns(events, 1).beams
}

interface BeamedRuns {
  beams: Beam[]
  /**
   * The run still open where the events run out, and the beam stated for it
   * where it holds one.
   */
  trailing: { run: readonly BeamedEvent[]; beam: Beam | undefined } | undefined
}

function beamRuns(
  events: readonly BeamedEvent[],
  level: number,
  /**
   * Whether the run these events make up carries on a beam from the measure
   * before, so an inner beam can carry on with it.
   */
  carriesOn = true,
): BeamedRuns {
  const beams: Beam[] = []
  let run: BeamedEvent[] = []
  // Whether the run carries on a beam from the measure before.
  let fromBefore = false

  const close = (): void => {
    const [only] = run
    if (run.length > 1) {
      beams.push({
        events: run.map((event) => event.id),
        beams: beamRuns(run, level + 1, fromBefore).beams,
        direction: undefined,
      })
    } else if (only !== undefined && level > 1 && only.beamCount >= level) {
      // A single event left at an inner level came from a begin, or carries
      // on a beam from the measure before. Where the note's value needs this
      // beam, it is a partial beam pointing at the rest of it. A repeated
      // begin (two begins with no end between) leaves the first note in this
      // shape.
      beams.push({ events: [only.id], beams: [], direction: fromBefore ? 'left' : 'right' })
    }
    // A single event whose value does not need this beam is a stray marker.
    // It is dropped with no warning, because the note is drawn correctly
    // without it.
    run = []
    fromBefore = false
  }

  for (const event of events) {
    const found = event.markers.get(level)
    const marker = found?.kind

    const hook = marker === undefined ? undefined : HOOK_DIRECTIONS.get(marker)
    if (hook) {
      // A hook belongs to the level it is written at, beside the runs there.
      // A note may carry hooks at several levels, as a 32nd beside a
      // double-dotted eighth does, and the deeper ones nest inside this one.
      beams.push({
        events: [event.id],
        beams: beamRuns([event], level + 1, false).beams,
        direction: hook,
      })
      continue
    }

    if (marker === 'begin') {
      close()
      run = [event]
    } else if (found?.kind === 'continue' || found?.kind === 'end') {
      if (run.length > 0) {
        run.push(event)
      } else if (carriesOn && event.continuesFrom !== undefined) {
        // The beam before it holds no begin, so there is nothing to join to.
        run = [event]
        fromBefore = true
      }
      // Anywhere else, an end or continue with no begin is not a beam, and
      // the notes are drawn correctly without it.
      if (marker === 'end') close()
    } else {
      close()
    }
  }
  const trailing = run.length > 0 ? run : undefined
  const stated = beams.length
  close()

  return {
    beams,
    trailing: trailing && { run: trailing, beam: beams.length > stated ? beams.at(-1) : undefined },
  }
}

/**
 * What a note says about its beams, by level. A note carries one <beam> per
 * level it is beamed at, so all of them are read: level 1 is the eighth-note
 * beam, level 2 the sixteenth, and so on.
 */
export function beamMarkers(
  element: ElementReader,
  context: ReadingContext,
): ReadonlyMap<number, BeamMarker> {
  const markers = new Map<number, BeamMarker>()
  for (const beam of element.children('beam')) {
    // Read before the marker is checked, so the fan and the text of a
    // dropped marker are not reported apart from it.
    attribute(beam, 'fan')
    const kind = trimmedText(beam)
    // The level is the attribute; the element's own text says what the beam
    // does there, as "begin" or "end". A level MusicXML does not define draws
    // no beam, and the measure adds up without it, so the marker is dropped
    // and reported, not refused.
    const level = beamLevel(beam, context)
    if (level === undefined) continue
    if (isBeamValue(kind)) {
      reportFan(beam, context)
      markers.set(level, { kind, written: context.writtenAt(beam) })
    } else {
      context.reportUndefinedText(beam, 'and the beam at its level stops before this note.')
      markers.set(level, { kind: undefined, written: context.writtenAt(beam) })
    }
  }
  return markers
}

/**
 * A fanned beam draws an accelerando or ritardando by spreading the beams.
 * Reading the fan keeps the unread-attribute sweep from reporting it, so it is
 * reported here.
 */
export function reportFan(beam: XmlElement, context: ReadingContext): void {
  const fan = attribute(beam, 'fan')
  if (fan === 'accel' || fan === 'rit') {
    const { code, ending } = attributeLoss('beam', 'fan')
    context.report(
      code,
      `A <beam> fanned as "${fan}" is drawn as a plain beam. Its fan ${ending}`,
      beam,
      'fan',
    )
  } else if (fan !== undefined && fan !== 'none') {
    context.reportUndefinedAttribute(beam, 'fan', 'and is not carried over.')
  }
}

/**
 * The level a <beam> states, or 1 where it states none. A level outside the
 * eight a stem can carry is reported, and gives nothing.
 */
function beamLevel(beam: XmlElement, context: ReadingContext): number | undefined {
  const stated = attribute(beam, 'number')
  if (stated === undefined) return 1
  const level = parseWholeNumber(stated)
  if (level !== undefined && level >= 1 && level <= MOST_BEAM_LEVELS) return level
  context.report(
    'unresolved:attribute-value',
    `The "number" of a <beam> is "${stated}", which is not one of the eight beam ` +
      'levels. The marker is dropped, and the beams beside it are drawn as if it ' +
      'had never been written.',
    beam,
    'number',
  )
  return undefined
}
