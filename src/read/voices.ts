// Turning MusicXML's one stream per measure into MNX's one sequence per voice.
//
// MusicXML writes a measure as a single stream with a cursor. Notes advance
// it, <backup> rewinds it so another voice can be written over the same span,
// <forward> skips ahead, and <chord> attaches a note to the one before it
// without moving. MNX instead states each voice separately, and each
// sequence runs without interruption from wherever it begins.
//
// So the reader has to follow the cursor, sort what it finds into voices, and
// state as a space anything a voice passes over in silence.

import { MusicXMLError } from '../errors.js'
import type { DocumentPath } from '../errors.js'
import { addFractions, compareFractions, fraction, subtractFractions } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import type { ReportContext, WarningCollector } from './collector.js'
import type { EventNotation } from './eventNotations.js'
import type { XmlElement } from '../xml/parse.js'
import type { BeamedEvent, BeamMarker } from './beams.js'
import type { PartLines } from './lines.js'
import type { CarriedTupletStop, TupletStart } from './tuplets.js'
import { MeasureTimeline } from './timeline.js'
import { MeasureCursor } from './measureCursor.js'
import type { EventTimeline } from './timeline.js'
import { Arpeggios } from './arpeggios.js'
import type { MeasureRestReports } from './measureRestForms.js'
import type {
  Event,
  FullMeasureRest,
  GraceGroup,
  GraceType,
  KitComponent,
  KitNote,
  Note,
  NoteValueQuantity,
  Space,
} from '../model/score.js'
import type { Draft } from './draft.js'
import { finishMeasure } from './finishedMeasure.js'
import type { FinishedMeasure, MeasureOpening } from './finishedMeasure.js'
import { graceGroupToJoin, layerOf, newLine, newVoiceBuilder } from './voiceLine.js'
import type {
  ChordToJoin,
  JoinedEvent,
  PlacedEvent,
  VoiceBuilder,
  VoiceLayers,
  VoiceLine,
} from './voiceLine.js'

/** A grace note just put in its group, with the run its group beams within. */
export interface PlacedGraceNote extends PlacedEvent {
  beams: BeamedEvent[]
}

/** Whether the voice rests its measure with a rest that fills it as read. */
function restFills(builder: VoiceBuilder): boolean {
  const origin = builder.measureRest?.origin
  return origin !== undefined && origin !== 'candidate'
}

function restBesideNotes(path: DocumentPath, line: number): MusicXMLError {
  return new MusicXMLError('A voice has both a rest that fills the measure and notes in it.', {
    path,
    line,
  })
}

/**
 * Collects a measure's notes into per-voice sequences while following
 * MusicXML's cursor. Callers push what they read in document order.
 */
export class MeasureBuilder {
  readonly #voices = new Map<string | undefined, VoiceLayers>()
  /** The chords of the measure marked as rolled or struck together. */
  readonly arpeggios = new Arpeggios()
  /** The stops carried in from the measures before, consumed as they are met. */
  readonly #carriedStops: CarriedTupletStop[]
  /**
   * The voices whose two-note tremolo the measure before left open at its
   * barline, until the voice's first note is read.
   */
  readonly #carriedTremolos: Set<string | undefined>
  readonly #timeline = new MeasureTimeline()
  readonly #cursor = new MeasureCursor()
  /**
   * What a chord member joins: the event written last, in whatever voice. A
   * rest written last, whether it fills the measure or is passed over,
   * leaves only a rest to join.
   */
  #lastWritten: VoiceLine | 'rest' | undefined
  // The first note naming no voice, for the report where others name one.
  #unnamedNote: XmlElement | undefined

  /** The voices that sound a note somewhere in the measure, rather than only rest. */
  readonly #soundingVoices: ReadonlySet<string | undefined>
  /** The lines of the part, which each line of the measure is matched to. */
  readonly #lines: PartLines
  /** Whether a <multiple-rest> opens a multi-measure rest at this measure. */
  readonly #opensMultimeasureRest: boolean
  /** The voices that write a rest with no <type> in this measure. */
  readonly #typelessRests = new Set<string | undefined>()

  constructor(
    carriedStops: readonly CarriedTupletStop[],
    carriedTremolos: readonly (string | undefined)[],
    soundingVoices: Iterable<string | undefined>,
    lines: PartLines,
    opensMultimeasureRest: boolean,
  ) {
    this.#lines = lines
    this.#opensMultimeasureRest = opensMultimeasureRest
    this.#carriedStops = [...carriedStops]
    this.#carriedTremolos = new Set(carriedTremolos)
    this.#soundingVoices = new Set(soundingVoices)
  }

  /** See MeasureCursor.position. */
  position(): Fraction {
    return this.#cursor.position()
  }

  /** The furthest the cursor has run in the measure. */
  furthest(): Fraction {
    return this.#cursor.furthest()
  }

  /** Moves the cursor, as <backup> and <forward> do. See MeasureCursor.shift. */
  shift(by: Fraction, warnings: WarningCollector, context: ReportContext, moved: XmlElement): void {
    this.#cursor.shift(by, warnings, context, moved)
  }

  /**
   * Passes over the time a note takes without writing it, as a note dropped
   * for being written over a rest that already fills the measure is. The note
   * stood where the cursor stands, so a cursor carried before the measure
   * start is taken to the start first, as it would be for a note written out.
   */
  passOver(by: Fraction): void {
    this.#cursor.writeAt()
    this.#lastWritten = 'rest'
    this.#cursor.advance(by)
  }

  /**
   * Passes over a rest that writes the measure a second time (see
   * restRepeatsMeasure). The cursor moves on, so a <backup> after it is read
   * from where the source stands, but the measure does not grow by it.
   */
  passOverRepeat(by: Fraction): void {
    this.#lastWritten = 'rest'
    this.#cursor.skip(by)
  }

  /**
   * Whether any line of this voice is already a rest filling the measure.
   * Asked across all of them, because resting the measure is something the
   * voice does rather than one of its lines. Whether a rest written over it
   * is dropped is restIsRedundant's question.
   */
  restsTheMeasure(voice: VoiceLine): boolean {
    return this.#layersFor(voice.name).layers.some(restFills)
  }

  /**
   * Draws the voice's rests though the source hides them, for a drawn rest
   * that is dropped because they already rest the measure.
   */
  drawHiddenRests(voice: VoiceLine): void {
    for (const { hiddenRests, measureRest } of this.#layersFor(voice.name).layers) {
      if (measureRest?.origin === 'fills') measureRest.silence = undefined
      for (const { reportDrawn } of hiddenRests.values()) reportDrawn()
      hiddenRests.clear()
    }
  }

  /**
   * Whether a rest written at the cursor is silence over the voice's measure
   * rest. A rest in the line that rests the measure is. A rest in a line laid
   * over it is only where the voice sounds no note in the measure: where it
   * does, the rest is part of that line's music.
   */
  restIsRedundant(voice: VoiceLine): boolean {
    if (!this.restsTheMeasure(voice)) return false
    return restFills(layerOf(voice)) || !this.#soundingVoices.has(voice.name)
  }

  /**
   * Whether a rest lasting `length` at the cursor writes this voice's measure
   * a second time, in a measure that opens a multi-measure rest. Some
   * exporters write that measure twice over: rests lasting the measure, then
   * one rest lasting as long again. The voice sounds no note in the measure,
   * and its line holds those rests alone, from the measure start to the
   * cursor, and each of them states its <type>.
   */
  restRepeatsMeasure(voice: VoiceLine, length: Fraction): boolean {
    const layer = layerOf(voice)
    const content = layer.tuplets.content()
    return (
      this.#opensMultimeasureRest &&
      !this.#typelessRests.has(voice.name) &&
      !this.#soundingVoices.has(voice.name) &&
      content.length > 0 &&
      // The voice sounds no note, so each event is a rest.
      content.every((item) => item.kind === 'event') &&
      compareFractions(layer.end, length) === 0 &&
      compareFractions(this.#cursor.at(), length) === 0
    )
  }

  /** Records that this voice writes a rest with no <type> in the measure. */
  writesTypelessRest(voice: VoiceLine): void {
    this.#typelessRests.add(voice.name)
  }

  /**
   * Whether the cursor stands where the measure begins. A <backup> reaching
   * past the start counts as the start, because that is where what follows
   * is written.
   */
  atMeasureStart(): boolean {
    return compareFractions(this.position(), fraction(0)) === 0
  }

  /**
   * Whether this voice holds nothing yet and the cursor stands where the
   * measure begins, so what comes next is the first thing the voice sounds.
   */
  opensMeasure(voice: VoiceLine): boolean {
    return layerOf(voice).tuplets.content().length === 0 && this.atMeasureStart()
  }

  /**
   * Whether this voice holds nothing yet but grace notes, which take none of
   * the measure's time, and silence the cursor passed over. Only then can it
   * take a rest filling the measure.
   */
  hasSoundedNothing(voice: VoiceLine): boolean {
    return layerOf(voice)
      .tuplets.content()
      .every((item) => item.kind === 'grace' || item.kind === 'space')
  }

  #requireRoomForMeasureRest(voice: VoiceLine, path: DocumentPath, line: number): void {
    // A tuplet or a tremolo open around the rest is its own refusal. It is
    // checked first, because a tuplet's own item is already in the content
    // and would otherwise refuse the rest as notes that are not there.
    const opened = layerOf(voice).tuplets.scaledBy()
    if (opened) {
      throw new MusicXMLError(
        `A rest that fills the measure is inside ${
          opened === 'tuplet' ? 'a <tuplet>' : 'a two-note tremolo'
        }. Such a rest lasts the whole measure, so nothing can scale its time.`,
        { path, line },
      )
    }
    if (!this.hasSoundedNothing(voice)) throw restBesideNotes(path, line)
  }

  /**
   * Notes a note that names no voice, grace notes included, for the report
   * where others in the measure name one. A chord member takes its chord's
   * voice, so it is not one.
   */
  namesNoVoice(note: XmlElement): void {
    this.#unnamedNote ??= note
  }

  /**
   * Settles which sequence of a voice the note now being read is written in,
   * and hands back its line. Called before anything asks the voice what is
   * open around it, because a note laid over what its voice is still sounding
   * goes to a sequence of its own, and the ratio scaling it, the brackets
   * holding it, the beams joining it and the grace notes ornamenting it all
   * have to reach the same one. A grace note and a chord member settle
   * nothing: see graceLine and chordToJoin.
   */
  beginNote(
    voice: string | undefined,
    note: XmlElement,
    warnings: WarningCollector,
    context: ReportContext,
    path: DocumentPath,
    line: number,
  ): VoiceLine {
    this.#cursor.writeAt()
    const layers = this.#layersFor(voice)
    const before = layers.layers[layers.active] as VoiceBuilder
    const taken = this.#layerAt(voice, note)
    if (taken !== before) this.#carryGrace(before, taken, warnings, context, path, line)
    taken.tuplets.closeImpliedBeneath(taken.end, warnings, context, path, line)
    return newLine(voice, taken)
  }

  /**
   * The line this voice last sounded in, which a grace note is read into, as
   * a grace note takes none of the measure's time. For grace notes only, and
   * for that note alone: the note it ornaments may carry its group to another
   * line once it begins.
   */
  graceLine(voice: string | undefined): VoiceLine {
    return newLine(voice, this.#builderFor(voice))
  }

  /**
   * Moves a grace group waiting where the cursor stands into the sequence
   * the note it ornaments turned out to take.
   *
   * A grace note takes none of the measure's time, so which line it belongs
   * to is not readable where it stands: it is the line of the note it leads
   * into, and that note may not be read for another <backup> or <forward>.
   * Reading the group into the line the voice last sounded in and carrying
   * it across settles it at the note, which is the first point the source
   * has said enough.
   *
   * A group taking its time from the note before it is drawn after that
   * note, so it belongs to the line that note is in and stays there. So does
   * a group a bracket closed on: the bracket holds it, and it is no longer
   * the last thing written in its line.
   */
  #carryGrace(
    from: VoiceBuilder,
    to: VoiceBuilder,
    warnings: WarningCollector,
    context: ReportContext,
    path: DocumentPath,
    line: number,
  ): void {
    const waiting = from.grace
    if (!waiting || compareFractions(waiting.at, this.#cursor.at()) !== 0) return
    if (waiting.group.graceType === 'stealPrevious') return
    if (from.tuplets.last() !== waiting.group) return

    // A bracket the group opened, or a run already full, ends the run the
    // ratio alone opened in the sequence it joins, as either does where the
    // group stays in its sequence.
    if (from.tuplets.bracketOpensOnLast() || to.tuplets.impliedFullAt(this.#cursor.at(), to.end)) {
      this.#closeImplied(to, warnings, context, path, line)
    }
    // The sequence it joins may have been silent since it last sounded, and
    // that silence comes before the group and the brackets it opened.
    this.#fillGap(to)
    from.tuplets.moveLastTo(waiting.group, to.tuplets, to.end, path, line)
    from.beams.moveGraceRun(waiting.beams, to.beams)
    to.placed.push(...from.placed.splice(waiting.placedFrom))
    to.last = from.last
    to.grace = { ...waiting, placedFrom: to.placed.length - waiting.group.content.length }
    from.grace = undefined
  }

  /**
   * Adds a note that stands on its own, at the cursor, and advances past it.
   * A gap since this voice last sounded becomes a space.
   */
  addEvent(
    voice: VoiceLine,
    event: Draft<Event>,
    notations: readonly EventNotation[],
    share: Fraction | undefined,
    duration: Fraction,
    path: DocumentPath,
    line: number,
    staff?: number,
  ): PlacedEvent {
    if (restFills(layerOf(voice))) throw restBesideNotes(path, line)

    const builder = layerOf(voice)
    this.#cursor.writeAt()
    this.#fillGap(builder)

    builder.tuplets.append(event)
    // A bracket completed once the measure is whole can take in a rest
    // written straight after it, where the source drew that rest as one of
    // the tuplet's own notes and left it outside the bracket. Telling one
    // from a rest that lasts what it is written as needs the time the source
    // gave it, which nothing else keeps. Kept for every event, so that
    // anything standing in a voice's list has one.
    builder.spent.set(event, duration)
    builder.grace = undefined
    builder.placed.push({ event, staff })
    builder.lastEvent = { id: event.id, staff }
    this.#lastWritten = voice
    const start = this.#cursor.at()
    builder.last = { event, notations, duration, share, start }
    this.#timeline.add(start, staff, false)
    builder.tuplets.addTremoloNote(event, duration)
    builder.end = addFractions(start, duration)
    this.#cursor.moveTo(builder.end)
    return { event, start, duration }
  }

  /**
   * States as a space whatever time this voice has passed over in silence
   * since it last sounded. MusicXML leaves such a gap implicit by moving its
   * cursor; MNX has to state it, because a sequence runs without interruption
   * from wherever it starts.
   */
  #fillGap(builder: VoiceBuilder): void {
    const gap = subtractFractions(this.#cursor.at(), builder.end)
    if (compareFractions(gap, fraction(0)) > 0) {
      builder.tuplets.addSkip(gap)
      builder.end = this.#cursor.at()
    }
  }

  /** See MeasureTimeline.hasGraceNotesAt. */
  hasGraceNotesAt(position: Fraction, staff?: number): boolean {
    return this.#timeline.hasGraceNotesAt(position, staff)
  }

  /**
   * The chord a note carrying <chord> joins: the event written last, in
   * whatever voice. A chord member may leave <voice> off, and Sibelius does,
   * so it belongs to the line of the event it joins rather than to the
   * unnamed voice.
   */
  chordToJoin(path: DocumentPath, line: number): ChordToJoin {
    const voice = typeof this.#lastWritten === 'object' ? this.#lastWritten : undefined
    const last = voice && layerOf(voice).last
    if (!last && this.#lastWritten !== 'rest') {
      throw new MusicXMLError('A <note> is marked as a chord with no note for it to join.', {
        path,
        line,
      })
    }

    // The event a note joins has to be a note itself. A rest sounds nothing,
    // so a note written onto one has no chord to be part of, the same way a
    // rest written into a chord has none.
    const body = last?.event.body
    if (!voice || !last || body?.kind !== 'notes') {
      throw new MusicXMLError('A <note> joins a rest, and a rest cannot be part of a chord.', {
        path,
        line,
      })
    }
    return { voice, last, body, staff: layerOf(voice).placed.at(-1)?.staff }
  }

  /**
   * Adds a note carrying <chord>, which sounds with the event before it
   * rather than after. The cursor does not move.
   */
  addChordNote(
    chord: ChordToJoin,
    note: Note,
    duration: Fraction | undefined,
    path: DocumentPath,
    line: number,
  ): JoinedEvent {
    this.#agreeWithChord(chord, duration, path, line)
    chord.body.notes = [...chord.body.notes, note]
    const { event, start, notations } = chord.last
    return { event, start, duration: chord.last.duration, notations }
  }

  /** The same, for a note struck on a percussion kit. */
  addChordKitNote(
    chord: ChordToJoin,
    note: KitNote,
    duration: Fraction | undefined,
    path: DocumentPath,
    line: number,
  ): JoinedEvent {
    this.#agreeWithChord(chord, duration, path, line)
    chord.body.kitNotes = [...chord.body.kitNotes, note]
    const { event, start, notations } = chord.last
    return { event, start, duration: chord.last.duration, notations }
  }

  /**
   * Every note of a chord belongs to one event, so they have to agree on how
   * long that event lasts.
   */
  #agreeWithChord(
    chord: ChordToJoin,
    duration: Fraction | undefined,
    path: DocumentPath,
    line: number,
  ): void {
    const chordDuration = chord.last.duration
    if (duration && chordDuration && compareFractions(duration, chordDuration) !== 0) {
      throw new MusicXMLError('A <note> in a chord lasts a different time from the chord.', {
        path,
        line,
      })
    }
  }

  /**
   * Adds a rest filling the measure, which then holds nothing but grace
   * notes and silence. MNX states such a rest on the sequence rather than as an event,
   * so a voice cannot be both. It stands in the content as a space of what
   * it `lasts` until the measure is whole, and `asEvent` is the event a note
   * value writes it as where grace notes stand beside it. `silence` is how long
   * it lasts where nothing is drawn for it, so it stays a space.
   */
  setFullMeasure(
    voice: VoiceLine,
    rest: FullMeasureRest,
    lasts: Fraction | undefined,
    staff: number | undefined,
    asEvent: (() => Event) | undefined,
    silence: Fraction | undefined,
    reports: MeasureRestReports,
    path: DocumentPath,
    line: number,
  ): void {
    const builder = layerOf(voice)
    if (this.restsTheMeasure(voice)) {
      throw new MusicXMLError('A voice has more than one rest that fills the measure.', {
        path,
        line,
      })
    }
    this.#requireRoomForMeasureRest(voice, path, line)

    this.#cursor.writeAt()
    this.#fillGap(builder)
    const at = this.#cursor.at()
    // The rest is the whole of this voice in this measure, so the staff it
    // names is the staff the sequence sits on.
    const placed = { event: undefined, staff }
    builder.placed.push(placed)
    const space: Space | undefined = lasts && { kind: 'space', duration: lasts }
    if (space) {
      builder.tuplets.append(space)
      builder.end = addFractions(at, space.duration)
      this.#cursor.moveTo(builder.end)
    }
    builder.grace = undefined
    this.#lastWritten = 'rest'
    builder.measureRest = {
      origin: 'fills',
      onSequence: rest,
      space,
      asEvent,
      at,
      placed,
      silence,
      reports,
      path,
      line,
    }
  }

  /**
   * Adds a rest filling the measure as an event, which then holds nothing
   * but grace notes and silence.
   */
  addMeasureRestEvent(
    voice: VoiceLine,
    event: Draft<Event>,
    notations: readonly EventNotation[],
    duration: Fraction,
    path: DocumentPath,
    line: number,
    staff: number | undefined,
  ): PlacedEvent {
    this.#requireRoomForMeasureRest(voice, path, line)
    const placed = this.addEvent(voice, event, notations, undefined, duration, path, line, staff)
    layerOf(voice).measureRest = { origin: 'fills-as-event' }
    return placed
  }

  /**
   * Starts the tuplets a note opens in this voice, outermost first. Notes
   * added after them go inside, until each is closed. `inner` and `outer` are
   * the note's cumulative <time-modification>; each level's own share is
   * settled by `tupletLevels`.
   */
  openTuplets(
    voice: VoiceLine,
    inner: NoteValueQuantity,
    outer: NoteValueQuantity,
    starts: readonly TupletStart[],
    warnings: WarningCollector,
    path: DocumentPath,
    line: number,
    /**
     * True where the ratio was read from the note rather than stated by a
     * <time-modification>. Such a ratio speaks for that one note, so the
     * multiples are scaled to what the bracket holds once it closes.
     */
    derived: boolean,
  ): void {
    const builder = layerOf(voice)
    // Time this voice has passed over in silence belongs before the brackets,
    // not inside them, where the tuplets' ratios would scale it.
    this.#fillGap(builder)
    builder.tuplets.openTuplets(inner, outer, starts, derived, builder.end, warnings, path, line)
  }

  /**
   * Starts a tuplet the source stated as a ratio with no bracket around it.
   * Opened only where nothing else is, so it is always the one frame this
   * voice is inside.
   */
  openImpliedTuplet(
    voice: VoiceLine,
    inner: NoteValueQuantity,
    outer: NoteValueQuantity,
    ratio: XmlElement,
  ): void {
    const builder = layerOf(voice)
    // Time this voice passed over in silence belongs before the tuplet, not
    // inside it, where the ratio would scale it.
    this.#fillGap(builder)
    builder.tuplets.openImplied(inner, outer, ratio, builder.end)
  }

  /**
   * Whether the tuplet the ratio alone opened in this voice holds all its
   * ratio counts once the time the voice has passed over in silence stands
   * inside it. False where no such tuplet is open.
   */
  impliedTupletFull(voice: VoiceLine): boolean {
    const builder = layerOf(voice)
    return builder.tuplets.impliedFullAt(this.#cursor.at(), builder.end)
  }

  /**
   * Whether the tuplet the ratio alone opened in this voice ends before a note
   * stating `quantities`. False where no such tuplet is open.
   */
  impliedTupletEndsBefore(
    voice: VoiceLine,
    quantities: { inner: NoteValueQuantity; outer: NoteValueQuantity } | undefined,
  ): boolean {
    const builder = layerOf(voice)
    return builder.tuplets.impliedEndsBefore(this.#cursor.at(), builder.end, quantities)
  }

  /** Closes the measure once every element of it is read. See finishMeasure. */
  finish(
    opening: MeasureOpening,
    settleSpanCovers: (length: Fraction, timeline: EventTimeline) => void,
    /** The components this part strikes, which is where a kit note's height is. */
    kit: ReadonlyMap<string, KitComponent>,
    warnings: WarningCollector,
    context: ReportContext,
    path: DocumentPath,
    line: number,
  ): FinishedMeasure {
    const measure = {
      voices: this.#voices,
      timeline: this.#timeline,
      arpeggios: this.arpeggios,
      lines: this.#lines,
      carriedStops: this.#carriedStops,
      unnamedNote: this.#unnamedNote,
      furthest: this.#cursor.furthest(),
    }
    return finishMeasure(measure, opening, settleSpanCovers, kit, warnings, context, path, line)
  }

  /**
   * Starts a two-note tremolo in this voice. The notes added while it is
   * open are gathered, and join the content as one item when it closes.
   */
  openTremolo(voice: VoiceLine, marker: { marks: number; element: XmlElement }): void {
    const builder = layerOf(voice)
    // Time this voice has passed over in silence belongs before the tremolo.
    this.#fillGap(builder)
    builder.tuplets.openTremolo(marker.marks, marker.element)
  }

  /** Records what an event said about the beams it carries. */
  addBeamMarkers(
    voice: VoiceLine,
    id: string,
    markers: ReadonlyMap<number, BeamMarker>,
    beamCount: number,
    start: Fraction,
    /** The run of a grace note's group, which its beams run within. */
    graceBeams: BeamedEvent[] | undefined,
  ): void {
    const builder = layerOf(voice)
    builder.beams.add(id, markers, beamCount, start, builder.lastEvent?.staff, graceBeams)
  }

  /**
   * Whether this stop closes a tuplet there is no bracket of its own to close:
   * one whose start was dropped where it could not be drawn, or one an earlier
   * measure closed at its barline. A bracket of that number standing open is
   * what the stop closes instead: the source numbers every tuplet 1 unless it
   * nests them, so a dropped start and an open bracket often share a number,
   * and taking the stop from the open bracket would leave it
   * open to the end of the measure. A run the ratio alone opened is not a
   * bracket, and no stop the source wrote is its own.
   *
   * The record is consumed, so a second stop stating the number closes an
   * open bracket as any other stop does.
   */
  closesDroppedTuplet(voice: VoiceLine, number: string): boolean {
    if (layerOf(voice).tuplets.takesDroppedStart(number)) return true

    // A stop written inside a bracket the source drew names that bracket,
    // however the source numbers the two, so a carried stop is taken only
    // where this voice has no such bracket open, in any of its lines. A run
    // the ratio alone opened is not one: the source drew no bracket for it,
    // and it ends by its own count rather than on a stop.
    //
    // A bracket cut at a barline is usually carried on by notes that state
    // the same ratio, which opens such a run. Without this test, the stop that
    // ends the source's bracket would close the run, and the record of the
    // cut bracket would stay for the rest of the part and match a later,
    // unrelated stop.
    const drawn = this.#layersFor(voice.name).layers.some((layer) =>
      layer.tuplets.insideDrawnBracket(),
    )
    if (drawn) return false

    const carried = this.#carriedStops.findIndex(
      (one) => one.voice === voice.name && one.number === number,
    )
    if (carried < 0) return false

    this.#carriedStops.splice(carried, 1)
    return true
  }

  /**
   * Closes the run the ratio alone opened in this voice, where one is open. A
   * skip that fills exactly what the run's ratio still counts goes inside it
   * first.
   */
  closeImpliedTuplet(
    voice: VoiceLine,
    warnings: WarningCollector,
    context: ReportContext,
    path: DocumentPath,
    line: number,
  ): void {
    this.#closeImplied(layerOf(voice), warnings, context, path, line)
  }

  #closeImplied(
    builder: VoiceBuilder,
    warnings: WarningCollector,
    context: ReportContext,
    path: DocumentPath,
    line: number,
  ): void {
    if (builder.tuplets.impliedCompletedAt(this.#cursor.at(), builder.end)) this.#fillGap(builder)
    builder.tuplets.closeImplied(builder.end, warnings, context, path, line)
  }

  /**
   * Adds a grace note, which takes none of the measure's time. Consecutive
   * grace notes gather into one group, as they are played and drawn, unless
   * they take their time from different sides.
   */
  addGraceNote(
    voice: VoiceLine,
    event: Event,
    notations: readonly EventNotation[],
    slashed: boolean,
    graceType: GraceType | undefined,
    staff?: number,
  ): PlacedGraceNote {
    const builder = layerOf(voice)
    this.#cursor.writeAt()
    // A grace note is drawn before the note it ornaments, so time the voice
    // has passed over in silence goes before the group. This keeps the group
    // beside its note, not at the point the voice last sounded.
    this.#fillGap(builder)

    const open = builder.grace

    this.#lastWritten = voice
    // Grace notes have no duration of their own, so a chord note joining one
    // has nothing to agree with.
    const start = this.#cursor.at()
    builder.last = { event, notations, duration: undefined, share: undefined, start }
    this.#timeline.add(start, staff, true)
    // Recorded like any other event, so the voice's staff counts it and a
    // grace note reaching across to the other staff says so.
    builder.placed.push({ event, staff })

    // Grace notes running together are one group, unless they take their time
    // from different sides. MusicXML tells an after-grace from the graces
    // leading into the next note by that alone: both are written as a run of
    // <grace> notes between the two, and only steal-time-previous says the
    // first belongs to the note before. MNX states one side per group, so the
    // run is cut where the side changes. A note naming no side joins whatever
    // is open.
    if (
      open !== undefined &&
      graceGroupToJoin(builder) === open.group &&
      (graceType === undefined ||
        open.group.graceType === undefined ||
        open.group.graceType === graceType)
    ) {
      const { group } = open
      if (builder.tuplets.last() !== group) builder.tuplets.moveIntoOpened(group)
      group.content = [...group.content, event]
      if (slashed) group.slashed = true
      group.graceType ??= graceType
      return { event, start, duration: undefined, beams: open.beams }
    }

    const group: GraceGroup = { kind: 'grace', content: [event], slashed, graceType }
    builder.tuplets.append(group)
    // Each group beams within itself, so each starts a run of its own.
    const beams = builder.beams.graceRun()
    // Held until the note it leads into says which sequence it is in. Its
    // own entry in `placed` is the one just pushed.
    builder.grace = { group, beams, at: start, placedFrom: builder.placed.length - 1 }
    return { event, start, duration: undefined, beams }
  }

  /**
   * Whether the measure before left a two-note tremolo open at its barline in
   * this voice. The record is consumed, because only the voice's first note
   * can be the one that stops it.
   */
  takesCarriedTremolo(voice: VoiceLine): boolean {
    return this.#carriedTremolos.delete(voice.name)
  }

  /** The sequence of this voice that what comes next is written in. */
  #builderFor(voice: string | undefined): VoiceBuilder {
    const layers = this.#layersFor(voice)
    return layers.layers[layers.active] as VoiceBuilder
  }

  #layersFor(voice: string | undefined): VoiceLayers {
    const existing = this.#voices.get(voice)
    if (existing) return existing

    const created: VoiceLayers = { layers: [newVoiceBuilder()], active: 0 }
    this.#voices.set(voice, created)
    return created
  }

  /**
   * The sequence of this voice with room at the cursor, made active.
   *
   * The one the voice last sounded in is preferred wherever it has room, so
   * that a run written as one run stays in one sequence: a beam, a bracket
   * or a chord split between two sequences is drawn as neither. Where it is
   * still sounding, the first sequence with room takes the note, and a new
   * one opens where every sequence is still sounding.
   */
  #layerAt(voice: string | undefined, note: XmlElement): VoiceBuilder {
    const layers = this.#layersFor(voice)
    const free = (candidate: VoiceBuilder) =>
      compareFractions(this.#cursor.at(), candidate.end) >= 0

    let index = free(layers.layers[layers.active] as VoiceBuilder)
      ? layers.active
      : layers.layers.findIndex(free)
    if (index === -1) {
      index = layers.layers.length
      layers.layers.push(newVoiceBuilder(note))
    }
    layers.active = index
    return layers.layers[index] as VoiceBuilder
  }
}
