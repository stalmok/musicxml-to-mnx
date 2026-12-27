// Reading a <note>: what sounds, for how long, and everything written on it.
//
// A <note> is not always an event of its own: one carrying <chord> joins the
// note before it, and one carrying <grace> takes none of the measure's time.
// Both are settled first, because what follows applies only to a note that
// stands in the cursor's path.

import { MusicXMLError } from '../../errors.js'
import { compareFractions, fraction } from '../../fraction.js'
import type { Fraction } from '../../fraction.js'
import type {
  Enclosure,
  EventNotes,
  EventRest,
  GraceType,
  KitNote,
  Markings,
  Note,
  NoteValue,
  NoteValueBase,
} from '../../model/score.js'
import type { ReadEvent, ReadLyricExtender } from '../shared/unfinished.js'
import type { XmlElement } from '../../xml/parse.js'
import { attribute, child, requireChild, trimmedText } from '../../xml/tree.js'
import { beamCountForValue, beamMarkers } from '../notation/beams.js'
import { readArpeggio } from '../notation/arpeggios.js'
import type { BeamedEvent } from '../notation/beams.js'
import { readDuration, requireDuration } from '../part/divisions.js'
import { describeLength, describeValue, lengthOf, noteValueOf } from '../shared/duration.js'
import type { ElementReader } from '../shared/element.js'
import { readEventNotations, reconcile, writtenFor } from '../notation/eventNotations.js'
import { reportHidden } from '../shared/unrepresentable.js'
import {
  readFermata,
  readMarkings,
  readStemDirection,
  reportPitchedOnly,
} from '../notation/marks.js'
import { readLyrics } from '../notation/lyrics.js'
import { readChordStatements } from './chordNotes.js'
import type { ChordNote } from './chordNotes.js'
import {
  dropRedundantRest,
  readRest,
  reportCutRest,
  reportMarkersOnMeasureRest,
  restsAlone,
  reportRestEventValue,
  restEventValue,
  setMeasureRest,
  silentLength,
} from './rests.js'
import type { FillsMeasure, MeasureRestCandidate } from './rests.js'
import { voiceNamed } from '../shared/voiceName.js'
import type { NoteStatement, TimedNote, VoicedNote } from './noteStatement.js'
import {
  closeTremoloAndTuplets,
  closeTuplets,
  openTupletsAndTremolo,
  reportChordMemberRatio,
} from './noteTuplets.js'
import { readIntegerInRange } from '../shared/numbers.js'
import { lengthOfTime } from '../part/partSignatures.js'
import type { PartState } from '../part/state.js'
import {
  drawnGraceValue,
  measuredValue,
  readWrittenValue,
  reportDurationMismatch,
} from './writtenValues.js'
import type { NoteScale } from './writtenValues.js'
import { pitchHeights, readKitNoteAt, readNoteAt, restStaffPosition } from './pitches.js'
import { holdFill, readRestEnclosure } from '../notation/noteheads.js'
import { entriesOf } from '../shared/tables.js'
import { readSlurs, readTies, statesSlurEnd } from './tiesAndSlurs.js'
import type { MeasureBuilder, PlacedGraceNote } from '../measure/voices.js'
import type { HeldMeasureRest, JoinedEvent, PlacedEvent, VoiceLine } from '../measure/voiceLine.js'
import type { MeasureContext, ReadingContext } from '../shared/readingContext.js'

export function readNote(
  written: ChordNote,
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): void {
  const { element } = written
  const { statement, voice } = readStatement(written, state, builder, context)

  // A note carrying <chord> sounds with the one before it, so it joins that
  // event rather than starting another. It is settled first because it is
  // not an event of its own: it opens no tuplet, and the ratio it repeats
  // belongs to the event it joins. It has no line of its own: it takes its
  // chord's.
  if (!voice) {
    readChordStatements(written, statement.written, context)
    readChordMember(statement, state, builder, context)
    return
  }
  const note: VoicedNote = {
    ...statement,
    voice,
    restEnclosure: statement.rest && readRestDrawing(statement, context),
  }
  if (dropsRestWrittenOver(note, state, builder, context)) return

  const opened = openTupletsAndTremolo(note, builder, context)

  const rest = readRestToPlace(note, state, builder, context)
  if (!note.grace && rest.fills && !rest.staysEvent) {
    reportMarkersOnMeasureRest(opened.markers, context)
    setMeasureRest(note, rest.fills, state, builder, context)
    return
  }

  const length = readLength(note, rest, state, context)
  const { event, endingLines } = readEvent(note, rest, length.value, state, context)
  const undrawn = isUndrawnRest(note, event)
  // A later note can take the line on, so what the rest loses waits until then.
  const held = undrawn && endingLines.length > 0
  // Set where a rest longer than the measure is cut to its length.
  let cutTo: Fraction | undefined
  const reportValue = (unseen: boolean) => {
    reportMeasureRestValue(note, rest, length, cutTo, unseen, context)
  }
  if (note.rest && !undrawn) note.reportHidden()
  if (rest.fills && !held) reportValue(undrawn)

  if (note.grace) {
    const placed = placeGraceNote(note, note.grace, event, state, builder, context)
    readEventSpanners(note, placed, placed.beams, state, builder, context)
    // A bracket can stop on a grace note, and the stop is read here as it is
    // on any other note. Left unread, the bracket would run on past the group
    // and take in whatever sounded next.
    closeTremoloAndTuplets(opened, placed, builder, voice, context, element.line)
    return
  }

  const placed = placeEvent(note, rest, event, length, builder, context)
  if (undrawn) {
    const written = lengthOf(length.value)
    const reportDrawn = () => {
      note.reportHidden()
      if (held) reportValue(false)
    }
    voice.markHiddenRest(event, {
      lasts: rest.fills || rest.candidate ? silentLength(note.duration, state, written) : written,
      reportDrawn,
      hold: held
        ? (space, whole) => {
            state.melismaLines.holdRest({
              event: event.id,
              measureIndex: context.measureIndex,
              lines: endingLines,
              space,
              reportDrawn,
              reportUndrawn: () => {
                if (!whole) reportValue(true)
              },
            })
          }
        : undefined,
    })
  }
  // A melisma line ending at a rest needs its id, which the sequence's rest
  // does not have, so the rest stays an event. Its value waits for the voice to
  // be whole only where it can be cut.
  if (endingLines.length === 0 || rest.candidate?.longerThan) {
    holdMeasureRest(note, rest, event, {
      endsLine: endingLines.length > 0,
      cutTo: (measure) => {
        cutTo = measure
      },
      reportEvent: () => {
        if (!held) reportValue(undrawn)
      },
    })
  } else if (rest.candidate && !held) reportValue(false)
  readEventSpanners(note, placed, undefined, state, builder, context)
  closeTremoloAndTuplets(opened, placed, builder, voice, context, element.line)
}

/**
 * Reads what every <note> states, whichever path places it, and the line of
 * its voice it is written in. A note of a chord has no line of its own.
 */
function readStatement(
  { element, chord }: ChordNote,
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): { statement: NoteStatement; voice: VoiceLine | undefined } {
  const { rest, pitch, unpitched } = readPitchOrRest(element, context)

  // A hidden rest written as a space loses nothing drawn. That is settled only
  // once the rest is placed, so its report waits until then.
  const hidden = attribute(element.element, 'print-object') === 'no'

  const notations = element.blocks('notations')
  const { hiddenTuplets, hiddenBlocks } = readHiddenBlocks(notations)
  const eventNotations = readEventNotations(notations)
  const fermata = convertedFermata(element, eventNotations)
  const reportHiddenNote = (only?: 'fermata') => {
    reportHidden(element.element, context)
    reportHiddenBlocks(hiddenBlocks, fermata, only, context)
  }
  if (!rest) reportHiddenNote()
  // <tied> is the visual side of a tie. Most of it repeats <tie>, but let-ring
  // and the drawn side live only on it, so it is read rather than skipped.
  const tieds = notations.flatMap((block) => block.children('tied'))

  const namedVoice = voiceNamed(element.child('voice'))
  const grace = element.child('grace')
  // MusicXML requires a <duration> on every note but a grace note.
  const timing = grace
    ? { grace, duration: readDuration(element, state, context) }
    : { grace, duration: requireDuration(element, state, context) }
  const own = readWrittenValue(element, context.path)
  const joins = element.child('chord') !== undefined
  // A note that joins a chord is compared with the chord, so it keeps its own value.
  const written = own ?? (joins ? undefined : chord.value(context.path))
  const voice = beginLine(element, namedVoice, grace !== undefined, builder, context)
  const staff = readStaff(element, state, context)

  // A rest may be pinned to a height with <display-step>/<display-octave>, read
  // against the clef in force on its staff. MNX states it as rest.staffPosition,
  // steps from the middle line. Without both, or without a clef to read them
  // against, the height cannot be placed and is reported rather than guessed.
  const staffPosition = rest && restStaffPosition(rest, hidden, staff, state, context)

  const statement: NoteStatement = {
    element,
    chord,
    notations,
    eventNotations,
    tieds,
    hiddenTuplets,
    namedVoice,
    ...timing,
    written,
    rest,
    pitch,
    unpitched,
    staff,
    staffPosition,
    hidden,
    reportHidden: reportHiddenNote,
  }
  return { statement, voice }
}

/** The one of <rest>, <pitch> and <unpitched> the note states. */
function readPitchOrRest(
  element: ElementReader,
  context: ReadingContext,
): Pick<NoteStatement, 'rest' | 'pitch' | 'unpitched'> {
  const rest = element.child('rest')
  const pitch = element.child('pitch')
  // A note struck on a percussion kit: no pitch, and a height on the staff
  // instead. What it strikes is a component of the part's kit.
  const unpitched = element.child('unpitched')
  const sounded = [rest, pitch, unpitched].filter((found) => found !== undefined)
  if (sounded.length > 1) {
    throw new MusicXMLError('A <note> states more than one of <pitch>, <unpitched> and <rest>.', {
      path: context.path,
      line: element.line,
    })
  }
  if (sounded.length === 0) {
    throw new MusicXMLError('A <note> states none of <pitch>, <unpitched> and <rest>.', {
      path: context.path,
      line: element.line,
    })
  }
  return { rest, pitch, unpitched }
}

/**
 * The <notations> blocks hidden with print-object="no", and the tuplets hidden
 * the same way.
 *
 * A hidden block still has its slur, fermata and everything else in it drawn,
 * because MNX cannot mark them invisible. The hiding is reported, naming what
 * the block holds. The exception is a block holding only <tuplet> markers: a
 * hidden tuplet notation is the tuplet drawn with no bracket, number or value,
 * which MNX's display settings state, so the hiding converts. Sources use this
 * to number only the first tuplet of a run. A block on a rest is reported once
 * the rest is placed, as the rest's own hiding is.
 */
function readHiddenBlocks(notations: readonly ElementReader[]): {
  hiddenTuplets: ReadonlySet<XmlElement>
  hiddenBlocks: readonly XmlElement[]
} {
  const hiddenTuplets = new Set<XmlElement>()
  const hiddenBlocks: XmlElement[] = []
  for (const { element: block } of notations) {
    const hidden = attribute(block, 'print-object') === 'no'
    if (!hidden) continue
    // An empty block has no child to lose, so it takes the first branch.
    if (block.children.every((child) => child.name === 'tuplet')) {
      for (const marker of block.children) hiddenTuplets.add(marker)
    } else {
      hiddenBlocks.push(block)
    }
  }
  return { hiddenTuplets, hiddenBlocks }
}

/**
 * The fermata of a note that is converted. MNX states one, the first written,
 * so a hidden block holding only later ones hides nothing drawn. Their loss is
 * reported as a fermata's. A chord's fermata is the one its own note writes, so
 * a note joining it converts none of its own.
 */
function convertedFermata(
  element: ElementReader,
  eventNotations: NoteStatement['eventNotations'],
): XmlElement | undefined {
  return element.child('chord') ? undefined : writtenFor(eventNotations, 'fermata')[0]?.found
}

/** Reports the hidden <notations> of a note. See NoteStatement.reportHidden for `only`. */
function reportHiddenBlocks(
  blocks: readonly XmlElement[],
  fermata: XmlElement | undefined,
  only: 'fermata' | undefined,
  context: ReadingContext,
): void {
  for (const block of blocks) {
    const holdsFermata = fermata !== undefined && block.children.includes(fermata)
    if (only !== undefined && !holdsFermata) continue
    if (!holdsFermata && block.children.every((one) => one.name === 'fermata')) continue
    reportHidden(block, context, only ?? block.children[0]?.name)
  }
}

/**
 * Which sequence of its voice this note is written in, settled before
 * anything asks the voice what is open around it.
 *
 * A chord member joins the event before it and settles nothing. Neither
 * does a grace note: it takes none of the measure's time, so it overlaps
 * nothing and cannot open a sequence on its own account. It is read into
 * the sequence the voice last sounded in and carried to the one its note
 * turns out to take.
 */
function beginLine(
  element: ElementReader,
  namedVoice: string | undefined,
  grace: boolean,
  builder: MeasureBuilder,
  context: ReadingContext,
): VoiceLine | undefined {
  if (element.child('chord') !== undefined) return undefined
  if (namedVoice === undefined) builder.namesNoVoice(element.element)
  return grace
    ? builder.graceLine(namedVoice)
    : builder.beginNote(namedVoice, element.element, context, element.line)
}

/**
 * Which staff the note names. It is range-checked even in a one-staff part,
 * so a note naming a staff that <staves> has not declared is rejected, not
 * placed on the first. It is stated only where the part has more than one
 * staff, and a note naming none there is on the first.
 */
function readStaff(
  element: ElementReader,
  state: PartState,
  context: ReadingContext,
): number | undefined {
  const staffElement = element.child('staff')
  const named = staffElement
    ? readIntegerInRange(staffElement, context.path, 1, state.staves.count)
    : undefined
  return state.staves.count > 1 ? (named ?? 1) : undefined
}

/** Reads how a rest is drawn, and accounts for what a rest cannot have. */
function readRestDrawing(
  { element, notations, hidden }: NoteStatement,
  context: ReadingContext,
): Enclosure | undefined {
  // MNX states a slide and tablature on a pitched note, and a rest is none.
  // They are reported before any path keeps or drops the rest.
  reportPitchedOnly(notations, 'rest', context)
  // A hidden rest draws no notehead, so one it states loses nothing.
  if (hidden) element.skip('notehead')
  // A rest sounds no instrument.
  element.skip('instrument')
  return hidden ? undefined : readRestEnclosure(element, context)
}

/**
 * Drops a rest written over silence its voice already has, and says whether it
 * did.
 */
function dropsRestWrittenOver(
  note: VoicedNote,
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): boolean {
  const { element, rest, voice, duration, written } = note
  if (!rest) return false

  // Asked first, because a rest that writes the measure a second time can be
  // marked as the measure's, and a second such rest is refused where it is placed.
  const at = builder.position()
  const repeats = builder.repeatedRests.take(element.element, at, duration, written)
  if (note.grace) return false
  if (repeats) {
    dropRedundantRest(note, rest, 'rests before', state, builder, context)
    return true
  }

  // Sources sometimes write an extra rest over a rest that already fills the
  // same voice's measure. Both are silence, so the measure rest stands and the
  // extra is dropped. That is settled before anything opens around the rest or
  // reads what it carries. A second rest marked as the measure's, or drawn to
  // its length, is refused where it is placed. One that fills it only by a
  // length no note value writes is read here before its own ratio opens, so
  // that length says nothing, and it is dropped.
  if (!builder.restIsRedundant(voice)) return false
  const reading = readRest(note, state, builder)
  if (reading.kind === 'fills' && reading.unwritableLength === undefined) return false
  dropRedundantRest(note, rest, 'measure rest', state, builder, context)
  return true
}

/** How a note stands against its voice's measure as a rest, once its tuplets are open. */
interface RestToPlace {
  /** Set where the note is the measure's rest. */
  fills: FillsMeasure | undefined
  /** Set where it may be, which is settled once the voice is whole. */
  candidate: MeasureRestCandidate | undefined
  /** Whether a rest filling the measure is kept as an event, for what it carries. */
  staysEvent: boolean
  /** The markings and the stem of a rest filling the measure, where it can stay an event. */
  markings: Markings | undefined
  stem: ReadEvent['stemDirection']
}

/**
 * MNX's rest filling the measure carries no marking and no stem, so a rest
 * a note value can write stays an event to keep either, as it does for a
 * lyric. Read once here, and the event takes what was read. Where no note
 * value can write the rest, both stay unread and are reported as a loss.
 */
function readRestToPlace(
  note: VoicedNote,
  state: PartState,
  builder: MeasureBuilder,
  context: ReadingContext,
): RestToPlace {
  const reading = readRest(note, state, builder)
  const fills = reading.kind === 'fills' ? reading : undefined
  const candidate = reading.kind === 'candidate' ? reading : undefined
  if (!fills?.canStayEvent) {
    return { fills, candidate, staysEvent: false, markings: undefined, stem: undefined }
  }
  const markings = readMarkings(note.eventNotations, context)
  const stem = readStem(note, context)
  // A hidden rest draws no stem it states.
  const carriesStem = stem !== undefined && !note.hidden
  const staysEvent = fills.needsEvent || Object.keys(markings).length > 0 || carriesStem
  return { fills, candidate, staysEvent, markings, stem }
}

/** The value a note is written as, and how long it lasts. */
interface NoteTime {
  value: NoteValue
  scale: NoteScale
  /**
   * How long the source says the note lasts. A rest filling the measure that is
   * longer than the time signature in force lasts the measure.
   */
  lasts: Fraction | undefined
  /** Whether the note is a rest written as the value it lasts. */
  lasting: boolean
}

function readLength(
  note: VoicedNote,
  { fills, candidate }: RestToPlace,
  state: PartState,
  context: ReadingContext,
): NoteTime {
  const { element, grace, voice, duration, written } = note
  // What the tuplets and tremolos open around this note scale its written
  // value by. A grace note takes none of the measure's time, so none of them
  // scales the <duration> an exporter writes on one.
  const scale: NoteScale = grace
    ? { factor: fraction(1), by: undefined }
    : { factor: voice.noteFactor(), by: voice.scaledBy() }

  const lasts = fills?.longerThan ? lengthOfTime(fills.longerThan) : duration
  // A rest that fills the measure, or may, is written as the value it lasts.
  // Inside a tuplet its <duration> is the time the ratio scales its written
  // value to, so the written value stands, as for any other note.
  const lasting = fills !== undefined || (candidate !== undefined && scale.by === undefined)
  if (written && lasts && !fills && !candidate) {
    reportDurationMismatch(element, written, lasts, scale, context)
  }

  const value =
    (lasting ? restEventValue(written, lasts) : written) ??
    // A grace note carries no <duration> to measure a value from, so where it
    // states no <type> the beams over it are what say how it is drawn.
    (note.duration === undefined
      ? drawnGraceValue(beamsOf(note), note.grace, context)
      : measuredValue(element, note.duration, scale, state, context.path))
  return { value, scale, lasts, lasting }
}

/** The event a note makes, before it is in its voice, and the melisma lines that end at it. */
function readEvent(
  note: VoicedNote,
  rest: RestToPlace,
  value: NoteValue,
  state: PartState,
  context: ReadingContext,
): { event: ReadEvent; endingLines: ReadLyricExtender[] } {
  const { element, eventNotations } = note
  const drawnAs = note.voice.insideTremolo() ? undefined : value.base
  const body = readBody(note, drawnAs, state, context)
  const id = state.ids.nextEvent()
  const { lyrics, endingLines } = readLyrics(element, note.voice.name, id, state, context)
  const stem = rest.fills ? rest.stem : readStem(note, context)
  const event: ReadEvent = {
    kind: 'event',
    id,
    staff: undefined,
    value,
    slurs: [],
    lyrics,
    stemDirection: note.rest && note.hidden ? undefined : stem,
    markings: rest.markings ?? readMarkings(eventNotations, context),
    fermata: readFermata(eventNotations, context),
    body,
  }
  if (!note.rest) checkHeldFill(note, event, note.voice, context)
  return { event, endingLines }
}

/**
 * Checks the fill of a note in a two-note tremolo against the value it is
 * drawn as. The value is halved where the tremolo turns out to have one end,
 * so the check waits for that.
 */
function checkHeldFill(
  { element }: NoteStatement,
  event: ReadEvent,
  voice: VoiceLine,
  context: ReadingContext,
): void {
  if (!voice.insideTremolo()) return
  const check = holdFill(element, context)
  if (check) voice.onTremoloSettled(() => check(event.value.base))
}

/** The direction of an event's stem, which any note of its chord can state. */
function readStem(
  { element, chord, rest }: NoteStatement,
  context: ReadingContext,
): ReadEvent['stemDirection'] {
  // MusicXML allows one <stem> in a <note>.
  const stem = element.child('stem') ?? chord.stem()
  return readStemDirection(stem, rest !== undefined, context)
}

/** The <beam>s of an event, which any note of its chord can state. */
function beamsOf({ element, chord }: NoteStatement): readonly XmlElement[] {
  element.children('beam')
  return chord.beams()
}

/** The rest or the note an event holds. */
function readBody(
  note: VoicedNote,
  drawnAs: NoteValueBase | undefined,
  state: PartState,
  context: ReadingContext,
): EventRest | EventNotes {
  if (note.rest) {
    return {
      kind: 'rest',
      staffPosition: note.staffPosition,
      ...(note.restEnclosure ? { enclosure: note.restEnclosure } : {}),
    }
  }
  // The event states this note's staff, so the note says nothing of its own.
  const read = readNoteOrKitNote(note, undefined, drawnAs, state, context)
  return 'pitch' in read
    ? { kind: 'notes', notes: [read], kitNotes: [] }
    : { kind: 'notes', notes: [], kitNotes: [read] }
}

/**
 * The note that sounds. `staff` is the staff it states where that is not its
 * event's. A note sounding neither a rest nor a pitch was refused before, so
 * one with no pitch strikes a kit.
 */
function readNoteOrKitNote(
  note: NoteStatement,
  staff: number | undefined,
  drawnAs: NoteValueBase | undefined,
  state: PartState,
  context: ReadingContext,
): Note | KitNote {
  if (note.pitch) return readNoteAt(note, note.pitch, staff, drawnAs, state, context)
  const unpitched = requireChild(note.element.element, 'unpitched', context.path)
  return readKitNoteAt(note, unpitched, staff, drawnAs, state, context)
}

/**
 * Whether a hidden rest is converted as a space, which holds nothing else. A
 * grace group and a two-note tremolo hold events alone. Whether a melisma line
 * ends at the rest is asked apart, because a later note can take the line on.
 */
function isUndrawnRest(note: VoicedNote, event: ReadEvent): boolean {
  const { element, voice } = note
  return (
    note.rest !== undefined &&
    note.hidden &&
    !note.grace &&
    !voice.insideTremolo() &&
    event.lyrics.size === 0 &&
    Object.keys(event.markings).length === 0 &&
    event.fermata === undefined &&
    !statesSlurEnd(element.element) &&
    child(element.element, 'beam') === undefined
  )
}

/**
 * Adds a grace note to its voice. It is drawn small beside the note it
 * ornaments and takes none of the measure's time, which is why it carries no
 * <duration>. It joins a group rather than standing in the cursor's path.
 */
function placeGraceNote(
  note: VoicedNote,
  grace: XmlElement,
  event: ReadEvent,
  state: PartState,
  builder: MeasureBuilder,
  context: ReadingContext,
): PlacedGraceNote {
  const { element, chord, eventNotations, voice, staff } = note
  // The slash of the chord is read here, and any of its notes can state it.
  attribute(grace, 'slash')
  const placed = builder.addGraceNote(
    voice,
    event,
    eventNotations,
    chord.slash() === 'yes',
    graceSideToKeep(chord.beams(), grace, voice, context),
    staff,
  )
  state.graceColors.take(event.id, element.element, context)
  return placed
}

/** Adds an event that takes time to its voice. */
function placeEvent(
  { element, eventNotations, voice, duration, staff }: TimedNote,
  { fills }: RestToPlace,
  event: ReadEvent,
  { scale }: NoteTime,
  builder: MeasureBuilder,
  { path }: ReadingContext,
): PlacedEvent {
  const { line } = element
  return fills
    ? builder.addMeasureRestEvent(
        voice,
        event,
        eventNotations,
        duration,
        restsAlone(fills),
        path,
        line,
        staff,
      )
    : builder.addEvent(voice, event, eventNotations, scale.factor, duration, path, line, staff)
}

/** Holds a rest that may be the measure's until the voice is whole. */
function holdMeasureRest(
  { voice }: VoicedNote,
  { candidate }: RestToPlace,
  event: ReadEvent,
  {
    cutTo,
    ...settling
  }: Pick<HeldMeasureRest, 'endsLine' | 'reportEvent'> & {
    /** Takes the length of the measure, where the rest is cut to it. */
    cutTo: (measure: Fraction) => void
  },
): void {
  // Only a rest is ever a candidate.
  if (!candidate || event.body.kind !== 'rest') return
  const { written, longerThan } = candidate
  const cut =
    longerThan &&
    (() => {
      const measure = lengthOfTime(longerThan)
      event.value = restEventValue(written, measure)
      cutTo(measure)
    })
  voice.markMeasureRest({ event, body: event.body, drawn: written, cut, ...settling })
}

/**
 * Reports what a rest that fills the measure, or may, loses of its value where
 * it stays an event. `cutTo` is the length of the measure, where a rest that may
 * fill it is cut to that. A rest that is `undrawn` loses nothing drawn.
 */
function reportMeasureRestValue(
  { element, written, duration }: VoicedNote,
  { fills, candidate }: RestToPlace,
  { lasts, scale, lasting }: NoteTime,
  cutTo: Fraction | undefined,
  undrawn: boolean,
  context: ReadingContext,
): void {
  if (written && duration && cutTo && !noteValueOf(cutTo)) {
    // The rest is converted as the value it is drawn as, not as long as the measure.
    reportDurationMismatch(element, written, duration, scale, context)
    return
  }
  if (lasting) reportRestEventValue(element, written, cutTo ?? lasts, undrawn, context)
  else if (candidate) {
    reportDurationMismatch(element, candidate.written, candidate.duration, scale, context)
  }
  const overlong = cutTo ? candidate : fills
  if (overlong && !undrawn) reportCutRest(overlong, context)
}

/** A note carrying <chord>, joined to the event before it. */
function readChordMember(
  note: NoteStatement,
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): void {
  const {
    element,
    notations,
    eventNotations,
    namedVoice,
    duration,
    written,
    rest: restElement,
    grace: graceElement,
    staff,
  } = note
  if (restElement) {
    throw new MusicXMLError('A rest cannot be part of a chord.', {
      path: context.path,
      line: element.line,
    })
  }
  // A chord member joins the note written just before it. Sibelius leaves
  // <voice> off a chord member, so the chord's voice is the one used, not
  // the member's.
  const chord = builder.chordToJoin(context.path, element.line)
  if (namedVoice !== undefined && namedVoice !== chord.voice.name) {
    context.report(
      'inconsistent:voice',
      `A note of a chord names voice ${namedVoice}, and the note it joins is in ` +
        `${chord.voice.name === undefined ? 'no named voice' : `voice ${chord.voice.name}`}. ` +
        'It is converted in the voice of the note it joins.',
      requireChild(element.element, 'voice', context.path),
    )
  }
  // The ratio a chord member repeats is that of the event it joins, and one
  // that disagrees is reported.
  element.skip('time-modification')
  reportChordMemberRatio(child(element.element, 'time-modification'), chord.last.share, context)
  // A grace member's slash and the side it takes its time from are the
  // group's, carried from the note that opened it. readChordStatements compares the
  // slash with the chord's. Both are read here so the sweep does not report a member for restating them; everything else
  // on the <grace> is left to the sweep. A member naming a side the chord
  // does not take is the source disagreeing with itself about one group.
  if (graceElement) {
    attribute(graceElement, 'slash')
    const open = chord.voice.graceType()
    for (const [side, named] of entriesOf(GRACE_TIME_ATTRIBUTES)) {
      if (attribute(graceElement, named) === undefined) continue
      if (open === undefined || open === side) continue
      context.report(
        'inconsistent:grace-time',
        `A note of a grace chord names ${named}, and the chord it joins takes its ` +
          'time from another side. The side the chord states is the one converted.',
        graceElement,
      )
    }
  }

  // A chord cannot be part grace note and part full note. The note the chord
  // opened with decides, and a member marked the other way is reported.
  const joinsGrace = chord.last.duration === undefined
  if (joinsGrace) state.graceColors.take(chord.last.event.id, element.element, context)
  if (joinsGrace === (graceElement === undefined)) {
    context.report(
      'inconsistent:grace',
      joinsGrace
        ? 'A note of a chord states no <grace>, and the grace note it joins does. It is ' +
            'converted as a grace note of that chord.'
        : 'A note of a chord is a grace note, and the note it joins is not. It is ' +
            'converted as a full note of that chord.',
      requireChild(element.element, 'chord', context.path),
    )
  }

  // MNX states the staff on the event and, where a note of a chord reaches
  // across to the other hand, on that note. A chord straddling the two
  // staves is ordinary piano writing, so only the note that differs from
  // the event's staff states one of its own.
  const reaches = staff !== undefined && staff !== chord.staff ? staff : undefined

  // A member is drawn as the value of the chord it joins.
  const drawnAs = chord.voice.insideTremolo() ? undefined : chord.last.event.value.base
  const chordNote = readNoteOrKitNote(note, reaches, drawnAs, state, context)
  checkHeldFill(note, chord.last.event, chord.voice, context)

  // Sibelius writes some chord members with a duration that disagrees with
  // the value every note of the chord is written as (a dotted half whose
  // duration dropped the dot). Where the written values agree the chord is
  // coherent: the written value is the one converted, and the duration is
  // reported rather than compared.
  const joins = chord.last.event.value
  const writtenMatches =
    written !== undefined && written.base === joins.base && written.dots === joins.dots
  const chordDuration = chord.last.duration
  if (
    writtenMatches &&
    duration &&
    chordDuration &&
    compareFractions(duration, chordDuration) !== 0
  ) {
    context.report(
      'inconsistent:duration',
      `A <note> in a chord lasts ${describeLength(duration)} but is written as ` +
        `${describeValue(written)}, as the chord is. The written value is the one converted.`,
      element.element,
    )
  }
  const chordDurationOrNone = writtenMatches ? undefined : duration
  let placed: JoinedEvent
  if ('pitch' in chordNote) {
    placed = builder.addChordNote(chord, chordNote, chordDurationOrNone, context.path, element.line)
  } else {
    placed = builder.addChordKitNote(
      chord,
      chordNote,
      chordDurationOrNone,
      context.path,
      element.line,
    )
  }
  readArpeggio(notations, placed, builder.arpeggios, chordNote, () => pitchHeights(state), context)
  // MNX states lyrics on the event, so a note of a chord sings on the chord's.
  const { event } = chord.last
  event.lyrics = readLyrics(
    element,
    chord.voice.name,
    event.id,
    state,
    context,
    event.lyrics,
  ).lyrics
  readSlurs(notations, placed, chord.voice.name, state, context, joinsGrace, chordNote.id)
  // Exporters write a chord's marks, fermata, tremolo and tuplet bracket on
  // every note of it. What restates an earlier note's is passed over: a
  // tuplet stop read again would close a bracket nothing opened.
  const ownMarkers = reconcile(placed.notations, chord.last.tupletMarkers, eventNotations, context)
  readTies(note, chordNote, chord.voice.name, placed, graceElement !== undefined, state, context)
  for (const marker of ownMarkers) {
    if (attribute(marker, 'type') !== 'start') continue
    // A bracket the chord's own note did not open cannot open here either:
    // the event a chord member joins is already placed by the time the
    // member is read, so the bracket would begin after the chord it
    // belongs to. The number is recorded so the stop that matches it is
    // dropped too, rather than closing the bracket around it.
    context.reportWhole(
      'unsupported:element',
      'A <tuplet> starts on a chord member, where the bracket would begin after the ' +
        'chord it belongs to, so it is not converted yet.',
      marker,
    )
    chord.voice.dropTupletStart(attribute(marker, 'number') ?? '1')
  }
  closeTuplets(builder, chord.voice, ownMarkers, context, element.line)
}

/**
 * The spanners and beams an event carries, read once it is in its voice: the
 * arpeggio it rolls, the ties on its notes, the slurs it joins, and its beam
 * markers. Shared by the grace path and the ordinary one, which differ only in
 * that a grace note beams within its own group.
 */
function readEventSpanners(
  statement: VoicedNote,
  placed: PlacedEvent,
  /** The run a grace note's group beams within; nothing for any other event. */
  graceBeams: BeamedEvent[] | undefined,
  state: PartState,
  builder: MeasureBuilder,
  context: MeasureContext,
): void {
  const { notations, voice } = statement
  const inGraceGroup = graceBeams !== undefined
  // The event's own note is the one these notations sit on: a chord member's
  // are read where the member is, against the note it added.
  const { event } = placed
  const { body } = event
  readArpeggio(
    notations,
    placed,
    builder.arpeggios,
    body.kind === 'notes' ? (body.notes[0] ?? body.kitNotes[0]) : undefined,
    () => pitchHeights(state),
    context,
  )
  // A rest sounds nothing, so a tie in its voice reaches across it.
  if (body.kind === 'notes') state.ties.sound(voice.name, inGraceGroup)
  for (const note of body.kind === 'notes' ? [...body.notes, ...body.kitNotes] : []) {
    readTies(statement, note, voice.name, placed, inGraceGroup, state, context)
  }
  readSlurs(notations, placed, voice.name, state, context, inGraceGroup)
  builder.addBeamMarkers(
    voice,
    event.id,
    beamMarkers(beamsOf(statement), context),
    beamCountForValue(event.value.base),
    placed.start,
    graceBeams,
  )
}

// MusicXML says where a grace note's time comes from with one attribute per
// side, each naming an amount: a percentage of the note beside it, or, for
// make-time, a length in divisions. MNX names the side and states no amount.
// Keyed by the side, so a side the model gains with no attribute here is
// never read.
const GRACE_TIME_ATTRIBUTES: Record<GraceType, string> = {
  stealPrevious: 'steal-time-previous',
  stealFollowing: 'steal-time-following',
  makeTime: 'make-time',
}

/**
 * The side to add a grace note with, once the beam over it has had its say.
 *
 * A run of grace notes is cut where the side changes, and each group beams
 * within itself, so a beam drawn across the cut would be left with one note
 * at each end and dropped. The beam is what the engraver drew, and the side
 * is playback, so a note beamed to the one before it stays in the open group
 * and the side it states is reported instead.
 */
function graceSideToKeep(
  beams: readonly XmlElement[],
  grace: XmlElement,
  voice: VoiceLine,
  context: ReadingContext,
): GraceType | undefined {
  const side = readGraceType(grace, context)
  const open = voice.graceType()
  if (side === undefined || open === undefined || open === side) return side
  const joined = beams.some(
    (beam) =>
      (attribute(beam, 'number') ?? '1') === '1' && ['continue', 'end'].includes(trimmedText(beam)),
  )
  if (!joined) return side
  context.report(
    'unrepresentable:grace-time',
    `A grace note states it takes its time from another side than the grace notes it ` +
      'is beamed to. MNX states one side for each group of grace notes, and splitting ' +
      'the group would break the beam, so the side already stated is the one converted.',
    grace,
  )
  return undefined
}

/**
 * Where a grace note takes its time from. MNX states the side on the group
 * and no amount, so the amount the source names is reported rather than
 * carried. A note naming more than one side keeps one and reports the rest,
 * because MNX states one. The sides are read in a fixed order rather than the
 * source's, because attributes carry none.
 */
function readGraceType(grace: XmlElement, context: ReadingContext): GraceType | undefined {
  let kind: GraceType | undefined
  for (const [type, written] of entriesOf(GRACE_TIME_ATTRIBUTES)) {
    const amount = attribute(grace, written)
    if (amount === undefined) continue
    if (kind !== undefined) {
      context.report(
        'unrepresentable:grace-time',
        `A grace note names ${written} as well as another side to take its time from. ` +
          'MNX states one side, and only one is converted.',
        grace,
      )
      continue
    }
    kind = type
    context.report(
      'unrepresentable:grace-time',
      `A grace note states ${written}="${amount}", and MNX states which side a grace ` +
        'group takes its time from without an amount. The side is converted and the ' +
        'amount is not.',
      grace,
    )
  }
  return kind
}
