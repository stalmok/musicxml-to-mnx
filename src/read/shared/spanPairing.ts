// Joining the two ends of something that spans a stretch of music, in the
// order the music has them rather than the order the document writes them.

import { compareFractions, isZero } from '../../fraction.js'
import type { SpanStop } from '../../model/score.js'
import type { WrittenAt } from './collector.js'
import { compareGraceIndexes, comparePositions } from './places.js'
import type { PartPosition } from './places.js'

/**
 * Where an end of a span is written, which is what puts the ends in order, and what
 * it marks, whichever end it is.
 */
export interface EndPlace extends PartPosition {
  /** What the source numbers it, so two open at once can be told apart. */
  number: string
  /**
   * Where the source writes it, for a span an <offset> can move. The ends of
   * such a span are in the order of the places they are written at, because an
   * offset moves the mark and not the end it belongs to.
   */
  cursor?: PartPosition
  /**
   * The place it marks. The two differ for the stop of an octave
   * shift: MNX states the end as the place of the last event covered, and
   * MusicXML writes the stop after that event. Ordering must still use where
   * the stop was written, or it would sort before the start it belongs to.
   * An octave shift stopped before any event of its measure covers the last
   * event before the barline, which is in a measure before.
   */
  covers: SpanStop
  /**
   * Which note at its position a stop is written before, where it follows grace
   * notes there. Counted as SpanStop says, once the measure is whole.
   */
  graceIndex?: number
  /**
   * Whether it is written at the end of its measure, the instant the next
   * measure begins. Settled once the measure is whole, and only for a hairpin.
   */
  atBarline?: boolean
  /**
   * The voice it is written in, where the thing has one. A stop takes the
   * open start of its own voice before any other, because exporters number a
   * slur within the voice they write it in and reuse the number in every
   * voice. A hairpin and an octave shift belong to the staff rather than a
   * voice and leave this unset; the staff below is what separates their ends.
   */
  voice?: string | undefined
  /**
   * The staff the source states on it, where it states one. A stop takes the
   * open start of its own staff before any other, the way a slur's stop takes
   * its own voice: an exporter that numbers each hand from 1 has both hands
   * holding a hairpin numbered 1 at once. An octave shift's stop also uses it
   * to read its end from its own staff's events. Left unset where the source
   * states none, which is not read as the first staff.
   */
  staff?: number | undefined
  /**
   * Whether the event it sits on is a grace note. A grace note sounds before
   * the beat, so its end comes first among the ends at one point, whichever
   * order the document writes them in.
   */
  grace?: boolean
  where: WrittenAt
}

/** A start, carrying what it opens, handed back when its stop is found. */
export interface StartEnd<T> extends EndPlace {
  kind: 'start'
  payload: T
  dropped?: undefined
}

/**
 * A start the reader dropped and already reported. It still takes its place
 * in pairing, so the stop the source wrote for it is consumed with it, not
 * reported as an orphan.
 */
export interface DroppedStartEnd extends EndPlace {
  kind: 'start'
  dropped: true
}

/** A stop, carrying what the join needs from the place it is written. */
export interface StopEnd<S> extends EndPlace {
  kind: 'stop'
  stop: S
  dropped?: undefined
}

/**
 * A stop the reader dropped and already reported. It still closes the start
 * it pairs with, so that start takes no later stop.
 */
export interface DroppedStopEnd extends EndPlace {
  kind: 'stop'
  dropped: true
}

/**
 * One end of something that spans a stretch of music: a tie, a slur, a
 * hairpin, an octave shift.
 *
 * These cannot be paired up as they are met, because MusicXML's document
 * order is not time order: a measure holding two voices is written as one
 * pass per voice with a <backup> between them, so a stop belonging to the
 * first voice is written before a start belonging to the second even though
 * the music has it the other way round.
 */
export type SpanEnd<T, S> = StartEnd<T> | DroppedStartEnd | StopEnd<S>

/**
 * How two ends falling at one point are ordered.
 *
 * A direction closes before the next one opens, so its stop goes first. A
 * slur is written on an event, and a grace note begins where the note it
 * ornaments begins, so a slur from the one to the other has both ends at one
 * point. There the document says which end is which.
 */
export type SamePoint = 'stop-first' | 'as-written'

/**
 * Which open start of its number a stop closes, for a span the rules of
 * pairSpans do not fit. A stop takes the most recently opened start it
 * `owns` and `prefers`, then the most recently opened one it owns, and where
 * it owns none, the most recently opened one it `reaches`.
 *
 * Where `voiceOf` is given, a start with a stop ahead that is of its voice is left
 * to that stop where the stop owns another start: one it prefers, or else the most
 * recently opened one with no such stop. A stop takes the most recently opened
 * start where that has no such stop, even over one it prefers. Otherwise a start
 * that nothing stops would take the stop of a later span.
 */
interface Claim<P extends EndPlace> {
  prefers: (start: P, stop: P) => boolean
  /** Names the voice and the staff of an end, where it states a voice. */
  voiceOf?: (end: P) => string | undefined
  owns: (start: P, stop: P) => boolean
  reaches: (start: P, stop: P) => boolean
}

/** What a span pairs by, beside the rules every span shares. */
interface Pairing<T, S, P extends EndPlace> {
  atSamePoint?: SamePoint
  noLength?: (start: (StartEnd<T> | DroppedStartEnd) & P, stop: StopEnd<S> & P) => void
  claim?: Claim<P>
  /** Whether grace notes stand between a start and a stop at one point. */
  overGraceNotes?: (open: T, stop: StopEnd<S> & P) => boolean
  /**
   * The grace index a stop on the beat ends a span with, where the span starts at that
   * point before grace notes of another voice. Undefined where there are none.
   */
  endOverGraceNotes?: (open: T, stop: StopEnd<S> & P) => number | undefined
  /**
   * Whether a stop that closes nothing states no more than the stop at its
   * instant that closed a span. Where it does, it is not reported.
   */
  repeats?: (stop: StopEnd<S> & P, earlier: StopEnd<S> & P) => boolean
}

/**
 * Joins each span's two ends, in the order the music has them: by measure,
 * then by where in the measure the cursor had reached. Ends falling at the
 * same point are ordered as `atSamePoint` says, and otherwise keep the order
 * they were read in.
 *
 * Several may carry the same number at once, so each number holds a stack. A
 * stop closes the most recently opened start in the same voice and staff,
 * and where that has none open, the most recently opened of any. The first
 * rule keeps two voices or two hands, each holding a span numbered 1, from
 * closing into each other. The fallback lets a span one voice opens close in
 * another. openedIn below states which rule applies to what. A `claim` gives
 * a span its own rules, as a tie's are.
 *
 * A stop whose covered point falls before its start is reported as a
 * backwards-stop, not joined.
 *
 * Where `noLength` is given, a stop with no start open that could be its own,
 * one in its voice and staff or one naming no staff, first takes a start of
 * its number, voice and staff at the same instant after it, and the two are
 * handed to `noLength`. An exporter writes a span that starts and stops at
 * one point with its stop first. Paired any other way, the stop closes
 * another staff's span, and its start takes some later stop of its number.
 *
 * Where `overGraceNotes` is given, such a stop is first joined to a start at its
 * point that has grace notes between the two. They take no time, so the order in
 * time alone puts the stop before that start. A start with a stop of its own
 * ahead is left to it where the stop can close another span, or where one has
 * closed at that point.
 *
 * Where `endOverGraceNotes` is given, a stop that would close such a start with no
 * length closes it over the grace notes after the start instead.
 *
 * A stop at the instant of one that closed a span restates it, as an
 * exporter writing each voice's own directions does. It takes a start of no
 * length only where nothing else would close that start: a start with a stop
 * of its own ahead opens the next span, the way a crescendo turns into a
 * diminuendo. Where it closes nothing and `repeats` the stop it restates,
 * nothing is lost, and it is not reported.
 *
 * A stop does not close a span of another staff that keepsOwnStop leaves to a
 * later stop.
 */
export function pairSpans<T, S, P extends EndPlace = EndPlace>(
  ends: readonly ((SpanEnd<T, S> | DroppedStopEnd) & P)[],
  join: (payload: T, stop: StopEnd<S> & P, start: StartEnd<T> & P) => void,
  report: (
    reason: 'orphan-stop' | 'unclosed-start' | 'backwards-stop',
    end: SpanEnd<T, S> & P,
  ) => void,
  {
    atSamePoint = 'stop-first',
    noLength,
    claim = { prefers: () => false, owns: openedIn, reaches: () => true },
    overGraceNotes,
    endOverGraceNotes,
    repeats,
  }: Pairing<T, S, P> = {},
): void {
  const open = new Map<string, ((StartEnd<T> | DroppedStartEnd) & P)[]>()
  const ordered = inTimeOrder(ends, atSamePoint)
  // The starts taken by a stop that is ordered before them.
  const taken = new Set<SpanEnd<T, S> | DroppedStopEnd>()
  // The last stop at each instant to close a span.
  const closing = new Map<string, (StopEnd<S> | DroppedStopEnd) & P>()
  // The points where a span has closed.
  const closedAt = new Set<string>()
  const partners = pairOnOwnStaff(ordered, claim, noLength !== undefined)

  for (const [index, end] of ordered.entries()) {
    if (end.kind === 'start') {
      if (!taken.has(end)) open.set(end.number, [...(open.get(end.number) ?? []), end])
      continue
    }

    const waiting = open.get(end.number) ?? []
    const own = findOwn(ordered, index, waiting, end, claim)
    // No start open on the stop's staff, and every one open names another
    // staff: none of them can be the stop's own.
    const elsewhere = waiting.every((start) => start.staff !== undefined && end.staff !== undefined)
    const restated = closing.get(instantOf(end))
    const reached = findLastOpened(
      waiting,
      (start) =>
        claim.reaches(start, end) &&
        !keepsOwnStop(ordered, index, start, partners, closedAt.has(pointOf(end))),
    )
    const hasOwnStop = (start: (StartEnd<T> | DroppedStartEnd) & P): boolean =>
      closedAhead(ordered, ordered.indexOf(start), start)
    if (!own && overGraceNotes && !end.dropped && end.graceIndex !== undefined) {
      const start = startAtInstant(
        ordered,
        index,
        end,
        taken,
        (later) => !later.dropped && overGraceNotes(later.payload, end),
      )
      const otherwise = reached !== undefined || closedAt.has(pointOf(end))
      if (start && !start.dropped && !(otherwise && hasOwnStop(start))) {
        taken.add(start)
        closing.set(instantOf(end), end)
        closedAt.add(pointOf(end))
        join(start.payload, end, start)
        continue
      }
    }
    if (!own && elsewhere && !end.dropped) {
      const start = startAtInstant(ordered, index, end, taken)
      const restates = start !== undefined && closedAt.has(pointOf(end)) && hasOwnStop(start)
      const graceIndex =
        start && !start.dropped ? endOverGraceNotes?.(start.payload, end) : undefined
      if (start && !start.dropped && !restates && graceIndex !== undefined) {
        taken.add(start)
        // Another voice that restates the stop has no grace notes either.
        closing.set(instantOf(end), end)
        end.covers = { measure: start.measure, position: start.position, graceIndex }
        closedAt.add(pointOf(end))
        join(start.payload, end, start)
        continue
      }
      if (start && !restates && noLength) {
        taken.add(start)
        noLength(start, end)
        continue
      }
    }

    const started = own ?? reached
    if (!started) {
      const repeated =
        restated !== undefined && !restated.dropped && !end.dropped && repeats?.(end, restated)
      if (!end.dropped && !repeated) report('orphan-stop', end)
      continue
    }
    waiting.splice(waiting.indexOf(started), 1)
    closing.set(instantOf(end), end)
    closedAt.add(pointOf(end))
    // The drop was reported where the end was read; the other end goes with it.
    if (started.dropped || end.dropped) continue

    // The stop's cursor sits past the start, or it would not have paired, but
    // the point it covers can still fall before it, when the two ends
    // interleave through a backup or forward, or when the stop opens the
    // measure the start opens.
    const covered = comparePositions(end.covers, started)
    if (covered < 0) {
      report('backwards-stop', end)
      continue
    }

    // Two offsets can bring the ends of a span to one point.
    if (noLength && covered === 0 && !overGraceNotes?.(started.payload, end)) {
      noLength(started, end)
      continue
    }

    join(started.payload, end, started)
  }

  for (const waiting of open.values()) {
    // A dropped start was reported when it was dropped; whether the source
    // ever closed it changes nothing about what was lost.
    for (const start of waiting) if (!start.dropped) report('unclosed-start', start)
  }
}

/** The open start of its own that the stop at `index` closes, if there is one. */
function findOwn<Start extends P, P extends EndPlace>(
  ordered: readonly (P & { kind: 'start' | 'stop' })[],
  index: number,
  waiting: readonly Start[],
  stop: P,
  { prefers, voiceOf, owns }: Claim<P>,
): Start | undefined {
  const newest = findLastOpened(waiting, (start) => owns(start, stop))
  if (!newest || prefers(newest, stop)) return newest
  const waits = voiceOf && waitsForItsVoice(ordered, index, voiceOf)
  if (waits && !waits(newest)) return newest
  return (
    findLastOpened(waiting, (start) => prefers(start, stop) && owns(start, stop)) ??
    (waits && findLastOpened(waiting, (start) => owns(start, stop) && !waits(start))) ??
    newest
  )
}

/**
 * Says of a start whether the next end of its number and voice after `index` is a
 * stop. One pass finds the answer for every voice.
 */
function waitsForItsVoice<P extends EndPlace>(
  ordered: readonly (P & { kind: 'start' | 'stop' })[],
  index: number,
  voiceOf: (end: P) => string | undefined,
): (start: P) => boolean {
  const { number } = ordered[index] as P
  const next = new Map<string, 'start' | 'stop'>()
  for (const end of ordered.slice(index + 1)) {
    const voice = end.number === number ? voiceOf(end) : undefined
    if (voice !== undefined && !next.has(voice)) next.set(voice, end.kind)
  }
  return (start) => {
    const voice = voiceOf(start)
    return voice !== undefined && next.get(voice) === 'stop'
  }
}

/**
 * The other end of each end, where every stop closes a start of its own and none
 * reaches to another staff. An end with no such partner is left out.
 */
function pairOnOwnStaff<T, S, P extends EndPlace>(
  ordered: readonly ((SpanEnd<T, S> | DroppedStopEnd) & P)[],
  claim: Claim<P>,
  joinsNoLength: boolean,
): Map<EndPlace, EndPlace> {
  const partners = new Map<EndPlace, EndPlace>()
  const open = new Map<string, ((StartEnd<T> | DroppedStartEnd) & P)[]>()
  for (const [index, end] of ordered.entries()) {
    const waiting = open.get(end.number) ?? []
    if (end.kind === 'start') {
      if (!partners.has(end)) open.set(end.number, [...waiting, end])
      continue
    }
    const own = findOwn(ordered, index, waiting, end, claim)
    const start = own ?? (joinsNoLength ? startAtInstant(ordered, index, end, partners) : undefined)
    if (!start || (!own && closedAhead(ordered, ordered.indexOf(start), start))) continue
    if (own) waiting.splice(waiting.indexOf(own), 1)
    partners.set(start, end).set(end, start)
  }
  return partners
}

/**
 * Whether an open start is left to a later stop of its own staff, and not closed
 * by the stop at `index` of another. It is not left to its later stop in two cases:
 *
 * - Another start needs that stop: one written at its instant, as for a span of
 *   no length, or one between the two stops that has no stop of its own and that
 *   no other stop between them can close.
 * - The later stop is past the next measure, and the stop at `index` restates no
 *   other. One of the two closes nothing, and the span is not stretched to the
 *   far one. A stop that restates another loses nothing where it closes nothing.
 */
function keepsOwnStop<T, S, P extends EndPlace>(
  ordered: readonly ((SpanEnd<T, S> | DroppedStopEnd) & P)[],
  index: number,
  start: (StartEnd<T> | DroppedStartEnd) & P,
  partners: ReadonlyMap<EndPlace, EndPlace>,
  restates: boolean,
): boolean {
  const stop = ordered[index]
  const later = partners.get(start)
  if (stop?.staff === undefined || start.staff === undefined || !later) return false
  if (!restates && later.measure - stop.measure > 1) return false

  const at = ordered.findIndex((end) => end === later)
  const beside = startAtInstant(ordered, at, later, new Set())
  if (beside && !partners.has(beside)) return false

  let unclosed = 0
  for (const end of ordered.slice(index + 1, at)) {
    if (end.number !== start.number || partners.has(end)) continue
    unclosed = end.kind === 'start' ? unclosed + 1 : Math.max(0, unclosed - 1)
  }
  return unclosed === 0
}

/** The most recently opened start that satisfies the rule, if any does. */
function findLastOpened<E>(waiting: readonly E[], keeps: (start: E) => boolean): E | undefined {
  for (let index = waiting.length - 1; index >= 0; index -= 1) {
    const start = waiting[index]
    if (start && keeps(start)) return start
  }
  return undefined
}

/**
 * The first start after `index` that falls at the instant `stop` marks, is
 * not already taken and satisfies the rule.
 */
function startAtInstant<T, S, P extends EndPlace>(
  ordered: readonly ((SpanEnd<T, S> | DroppedStopEnd) & P)[],
  index: number,
  stop: EndPlace,
  taken: { has: (start: SpanEnd<T, S>) => boolean },
  keeps: (start: (StartEnd<T> | DroppedStartEnd) & P) => boolean = () => true,
): ((StartEnd<T> | DroppedStartEnd) & P) | undefined {
  for (const later of ordered.slice(index + 1)) {
    if (later.kind !== 'start' || taken.has(later) || !startsWhereStops(later, stop)) continue
    if (keeps(later)) return later
  }
  return undefined
}

/**
 * Whether the next end of a start's number, voice and staff after `index` is
 * a stop, which would close it.
 */
function closedAhead<E extends EndPlace & { kind: 'start' | 'stop' }>(
  ordered: readonly E[],
  index: number,
  start: EndPlace,
): boolean {
  const next = ordered
    .slice(index + 1)
    .find((later) => later.number === start.number && openedIn(later, start))
  return next?.kind === 'stop'
}

/**
 * The instant a stop is written at, with its number, voice and staff: the
 * point and, where grace notes sit there, the one it marks.
 */
function instantOf(stop: EndPlace): string {
  return `${pointOf(stop)} ${String(stop.covers.graceIndex)}`
}

/** The point a stop is written at, with its number, voice and staff. */
function pointOf(stop: EndPlace): string {
  return JSON.stringify([
    stop.number,
    stop.voice,
    stop.staff,
    stop.measure,
    stop.position.num,
    stop.position.den,
  ])
}

/**
 * Whether two ends are written in one voice and one staff.
 *
 * "Where" is the voice for a tie or a slur, and the staff for a hairpin or an
 * octave shift, each of which states the one the other leaves unset.
 */
export function openedIn(start: EndPlace, end: EndPlace): boolean {
  return start.voice === end.voice && start.staff === end.staff
}

/**
 * Whether a start falls at the instant a stop of its number, voice and staff
 * marks: the same point, or the first beat after the barline the stop is
 * written at.
 */
function startsWhereStops(start: EndPlace, stop: EndPlace): boolean {
  if (start.number !== stop.number || !openedIn(start, stop)) return false
  if (start.measure === stop.measure) return compareFractions(start.position, stop.position) === 0
  return stop.atBarline === true && start.measure === stop.measure + 1 && isZero(start.position)
}

/**
 * The ends in the order they are paired: by measure, then by point in it,
 * then by the rules below.
 *
 * Two ends this calls equal keep the order the document wrote them in, which
 * is what decides which start a stop closes when several of one number open
 * at one point. That rests on Array.prototype.sort being stable, which it is
 * required to be.
 */
export function inTimeOrder<E extends EndPlace & { kind: 'start' | 'stop' }>(
  ends: readonly E[],
  atSamePoint: SamePoint,
): E[] {
  const placeOf = (end: E) => end.cursor ?? end
  const instantAt = ({ measure, position }: PartPosition) =>
    JSON.stringify([measure, position.num, position.den])
  // Where an offset moves an end written at an instant, the ends there are not
  // at one point, and only the document says which comes first.
  const asWritten = new Set(
    ends
      .map((end) => instantAt(placeOf(end)))
      .filter((at, index) => at !== instantAt(ends[index] as E)),
  )
  return [...ends].sort((a, b) => {
    const [placeA, placeB] = [placeOf(a), placeOf(b)]
    const byPosition = comparePositions(placeA, placeB)
    if (byPosition !== 0) return byPosition
    if (asWritten.has(instantAt(placeA))) return 0
    // A grace note sounds before the beat, so its end comes first whichever
    // order the document writes the two in. Another voice can write the
    // other end of the slur ahead of the grace note that opens it.
    if ((a.grace ?? false) !== (b.grace ?? false)) return a.grace ? -1 : 1
    if (atSamePoint === 'stop-first' && a.kind !== b.kind) return a.kind === 'stop' ? -1 : 1
    // Only a stop states one, and one that states none is before the grace notes.
    return compareGraceIndexes(a.graceIndex, b.graceIndex)
  })
}

/** A key for something in a voice: what a tie pairs by, or a slur's number. */
export function voiceKey(voice: string | undefined, key: string): string {
  return JSON.stringify([voice, key])
}
