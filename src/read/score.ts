// Reads a MusicXML document into the score model: the score, its
// parts, and the walk through each measure. What a measure holds is read by
// the modules in the directories beside this one.
//
// Two rules shape the whole stage: input that is structurally broken, or that
// we cannot convert faithfully, raises a MusicXMLError rather than being
// guessed at; and any element carrying notation we do not convert is reported
// as a warning rather than passed over in silence.

import { MusicXMLError } from '../errors.js'
import type { DocumentPath } from '../errors.js'
import { GENERATED_ID_KINDS, GENERATED_ID_PATTERN, MNX_ID_PATTERN, renamedId } from '../ids.js'
import type {
  Key,
  BarlineType,
  Clef,
  Dynamic,
  Fermata,
  RepeatEnd,
  GlobalMeasure,
  GroupingItem,
  Measure,
  Part,
  Score,
  StaffConfig,
  Tempo,
  TimeSignature,
} from '../model/score.js'
import { chordNotesOf } from './notes/chordNotes.js'
import type { WarningCollector } from './shared/collector.js'
import type { XmlElement } from '../xml/parse.js'
import { attribute, children, peekAttribute, requireAttribute } from '../xml/tree.js'
import { readAttributes } from './elements/attributes.js'
import type { MeasureRepeatReading } from './elements/attributes.js'
import { Endings, RepeatsAcrossEdges, readBarline } from './elements/barlines.js'
import type { Neighbors } from './elements/barlines.js'
import { DirectionVoices, readDirection, readNoteDynamics } from './directions/directions.js'
import type { DirectionReading } from './directions/directions.js'
import { GraceMarks, takeGraceIndex } from './part/graceMarks.js'
import { RestatedMarks } from './part/restatedMarks.js'
import { readSound, soundSigns } from './directions/sounds.js'
import { requireDuration } from './part/divisions.js'
import { lyricLineOrder } from './notation/lyrics.js'
import type { PlayedInstruments } from './part/instrumentChanges.js'
import { changeEvents, changeNotes } from './shared/sequenceItems.js'
import { splitAt, splitParts } from './score/splitParts.js'
import { Stretches } from './score/stretches.js'
import { respellPastFlip } from './shared/transposition.js'
import { describeLength, lengthOf } from './shared/duration.js'
import {
  ElementReader,
  reportUnreadAttributes,
  reportUnreadText,
  stated,
} from './shared/element.js'
import type { Stated } from './shared/element.js'
import { writtenGrouping } from './header/part-groups.js'
import { compareFractions, fraction, negate } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import { readNote } from './notes/notes.js'
import { readPartList } from './header/partList.js'
import { readDefaults, readIdentification } from './header/scoreHeader.js'
import {
  hasSeveralStaves,
  brokenSystems,
  laterEndings,
  soundingVoices,
  voiceNames,
} from './part/readAhead.js'
import type { PartList } from './header/partList.js'
import { hiddenBySystem } from './part/hiddenStaves.js'
import type { HiddenStaves } from './part/hiddenStaves.js'
import type { LyricLines } from './notation/lyricLines.js'
import { MeasureMarks } from './part/measureMarks.js'
import type { SoundTempo } from './part/measureMarks.js'
import { labelsBySystem, NameChanges } from './part/nameChanges.js'
import { measureEnds, pickupLengths, placeAttributes } from './elements/measureWalk.js'
import { markNextNotes } from './score/nextNotes.js'
import { readPrint } from './elements/print.js'
import { IdGenerator } from './shared/idGenerator.js'
import {
  compareMarks,
  drawingOf,
  sameFermata,
  restatesColor,
  sameRepeatEnd,
} from './part/globalMeasures.js'
import type {
  KeysAcrossParts,
  NavigationMark,
  ReadGlobalMeasure,
  ReadJump,
  UndrawnSign,
} from './part/globalMeasures.js'
import { settleJumps } from './score/jumps.js'
import { mergeGlobalMeasures } from './score/mergeMeasures.js'
import { MarksAtBarline, joinSignsAtBarlines, marksAtScoreEnds } from './score/signsAtBarlines.js'
import { writtenLengthOf } from './notation/tuplets.js'
import { MeasureRepeats } from './elements/measureRepeats.js'
import { MultimeasureRests, settleMultimeasureRests } from './score/multimeasureRests.js'
import type { PartCollector } from './part/partCollector.js'
import { canShareNote, settleGraceIndex } from './shared/places.js'
import { lengthOfTime, sameMeter, TIME } from './part/partSignatures.js'
import type { HeldSignatures } from './part/partSignatures.js'
import { RepeatedRests } from './measure/repeatedRests.js'
import {
  changesToScore,
  MeasureSignatures,
  reportMoved,
  scoreTimesInForce,
  timesInForce,
  settleKeysAcrossParts,
  timeDifferences,
} from './elements/signatures.js'
import type { LateSignature, MeasureTimes } from './elements/signatures.js'
import { measureLength, newPartState } from './part/state.js'
import { attributeLoss, elementLoss } from './shared/unrepresentable.js'
import type { PartState } from './part/state.js'
import type {
  GracedMark,
  ReadClef,
  ReadFine,
  ReadPart,
  ReadPartMeasure,
  ReadScore,
  ReadSign,
  ReadStaffConfig,
} from './shared/unfinished.js'
import { MeasureBuilder } from './measure/voices.js'
import { MeasureContext, PartContext, ScoreContext } from './shared/readingContext.js'
import type { ReadingContext } from './shared/readingContext.js'

interface PartReading {
  part: ReadPart
  /** The <part>, for the warnings about it reported once every part is read. */
  element: XmlElement
  /** The part's own time signatures in each of its measures, by position. */
  ownTimes: readonly MeasureTimes[]
  /** What this part declared for each of its measures, by position. */
  globals: readonly ReadGlobalMeasure[]
  /** The keys each measure writes after its start. */
  lateKeys: readonly (readonly LateSignature<Key>[])[]
  /** The signatures each measure takes from the one before. */
  held: readonly HeldSignatures[]
  /** The instruments the part is split into, where it changes between them. */
  instruments: PlayedInstruments | undefined
  /** The staves of the part the source hides. */
  hiddenStaves: HiddenStaves
  nameChanges: NameChanges
  /** The <sound tempo> statements of each of its measures, by position. */
  soundTempos: readonly (readonly SoundTempo[])[]
  /** The signs each of its measures marks only for playback, by position. */
  undrawn: readonly (readonly Stated<UndrawnSign>[])[]
  /** Where the cursor of each of its measures ends, by position. */
  ends: readonly Fraction[]
  /** How long each of its measures lasts, and where it is, by position. */
  extents: readonly MeasureExtent[]
}

/** A part, with its own time signatures beside the ones its measures are read in. */
interface TimedPart extends Pick<PartReading, 'element' | 'ownTimes'> {
  readonly times: readonly (TimeSignature | undefined)[]
}

interface MeasureExtent {
  /** How long the measure's longest sequence lasts. */
  lasts: Fraction
  path: DocumentPath
  line: number
}

/**
 * What the measures of a part hand on to be settled once the part is read,
 * besides what they hand to the part's state. settleMeasures settles them in the
 * order readPart builds them in, after the state's own, and says what depends on
 * the order.
 */
type MeasureCollectors = {
  endings: Endings
  repeatsAcrossEdges: RepeatsAcrossEdges
  measureRepeats: MeasureRepeats
  directionVoices: DirectionVoices
}

interface MeasureReading {
  measure: ReadPartMeasure
  global: ReadGlobalMeasure
  lateKeys: readonly LateSignature<Key>[]
  held: HeldSignatures
  /**
   * The <sound tempo> statements this measure made, held until every part has
   * been read and the marks the score draws are known.
   */
  soundTempos: readonly SoundTempo[]
  undrawn: readonly Stated<UndrawnSign>[]
  /** The furthest its cursor ran. */
  end: Fraction
  /** Where the measure is, for a refusal that names it. */
  path: DocumentPath
  line: number
}

export function readScore(root: XmlElement, warnings: WarningCollector): Score {
  requirePartwise(root)
  const context = new ScoreContext(warnings)
  const reader = new ElementReader(root)
  // The parts themselves are read below, one at a time, each with a reader of
  // its own. Everything else the document holds is read here or reported.
  reader.skip('part')
  const { musicFont, concertPitch, lyricLines } = readDefaults(reader, context)
  const { declaresBeams, declaresAccidentals } = readIdentification(reader, context)
  const partList = readPartList(reader, context)
  reader.reportUnread(context)

  const readings = readParts(root, partList, lyricLines, context)
  const keys = settleKeys(readings, warnings)
  const times = settleTimes(readings, warnings)
  const flips = keys.parts.map((part) => part.flips)
  const globalMeasures = settleGlobalMeasures(readings, keys, times, context)
  requireMeasuresWithinTime(readings, times)
  reportUnwrittenParts(partList, readings, warnings)

  // MNX reads a measure stating no key, and none before it, as C major.
  let inForce = 0
  const concertKeys = globalMeasures.map((measure) => (inForce = measure.key?.fifths ?? inForce))
  const parts = respellParts(readings, flips, concertKeys)
  // MusicXML draws a melisma line only where a lyric states <extend>, so the
  // lines read are every line the lyrics draw.
  const sungLines = lyricLineOrder(parts)
  const named = renamePartIds(
    {
      globalMeasures,
      parts,
      // A staff pointing at a part the score does not hold would dangle, so the
      // grouping keeps only parts that were written.
      grouping: writtenGrouping(
        partList.grouping,
        parts.map(({ id }) => id),
      ),
      sounds: partList.sounds,
      lyricLines: sungLines,
      lyricLineMetadata: lyricLines.metadata(sungLines, warnings),
      ...(musicFont !== undefined ? { musicFont } : {}),
      ...(declaresBeams ? { declaresBeams } : {}),
      ...(declaresAccidentals ? { declaresAccidentals } : {}),
      ...(sungLines.length > 0 ? { statesAllLyricExtenders: true } : {}),
      ...(concertPitch ? { concertPitch } : {}),
    },
    readings,
    warnings,
  )
  const split = splitByInstrument(
    settleStaffDrawing(named, readings, warnings),
    readings,
    flips,
    concertKeys,
    warnings,
  )
  return { ...split, parts: settleNoteOrder(split.parts) }
}

/** Refuses a document that is not a <score-partwise>. */
function requirePartwise(root: XmlElement): void {
  if (root.name === 'score-partwise') return
  let message: string
  if (root.name === 'score-timewise') {
    message = 'Timewise MusicXML is not supported; convert it to partwise first.'
  } else if (root.name.includes(':')) {
    // The parser does not resolve XML namespaces, so a prefix stays on the
    // element name and no reader will match it. Name the prefix rather than
    // report a <score-partwise> document as missing.
    message =
      `This document's root is <${root.name}>, an element with an XML namespace ` +
      'prefix. Namespaces are not resolved, so the prefix must be removed for the ' +
      'root to read as <score-partwise>.'
  } else {
    message = `Expected a <score-partwise> document, found <${root.name}>.`
  }
  throw new MusicXMLError(message, { path: [], line: root.line })
}

/** What is read ahead over the whole score, and every part is read with. */
interface ScoreAhead {
  /** The score's time signature at each measure. */
  readonly times: readonly (TimeSignature | undefined)[]
  /** How long each pickup lasts, by its measure. Measured once, where a part asks. */
  readonly pickups: () => ReadonlyMap<number, Fraction>
  /** As readAhead's laterEndings gives them. */
  readonly endings: ReadonlyMap<number, number>
  /** The measures that start a system or a page after the first. */
  readonly systems: ReadonlySet<number>
}

/** What the parts of the score share, and each adds to as it is read. */
type SharedState = Pick<PartState, 'ids' | 'lyricLines'>

/** Reads every part, with what is read ahead of them over the whole score. */
function readParts(
  root: XmlElement,
  partList: PartList,
  lyricLines: LyricLines,
  context: ScoreContext,
): PartReading[] {
  const partElements = children(root, 'part')
  requireEqualMeasureCounts(partElements, context.path)
  const partTimes = partElements.map(timesInForce)
  const scoreTimes = scoreTimesInForce(changesToScore(TIME, partTimes))
  // A measure is read in the part's own time signature, or else the score's.
  const timedParts = partElements.map((element, part) => {
    const ownTimes = partTimes[part] as MeasureTimes[]
    return {
      element,
      times: scoreTimes.map((time, index) => ownTimes[index]?.inForce ?? time),
      ownTimes,
    }
  })
  let pickups: ReadonlyMap<number, Fraction> | undefined
  const ahead: ScoreAhead = {
    times: scoreTimes,
    pickups: () => (pickups ??= pickupLengths(partElements)),
    endings: laterEndings(root),
    systems: brokenSystems(root),
  }
  const shared = { ids: new IdGenerator(), lyricLines }
  return timedParts.map((part) => readPart(part, partList, ahead, shared, context))
}

/** Settles the keys the parts state against each other. */
function settleKeys(
  readings: readonly PartReading[],
  warnings: WarningCollector,
): ReturnType<typeof settleKeysAcrossParts> {
  // Held by position rather than by part id, which two parts can share.
  return settleKeysAcrossParts(
    readings.map(({ globals, held, lateKeys, part, instruments }) => {
      const stretches = instruments && new Stretches(instruments)
      return {
        globals,
        held,
        instruments: {
          transpositions: instruments?.instruments.map(({ transposition }) => transposition) ?? [
            part.transposition,
          ],
          at: (measure: number) => instruments?.byMeasure[measure] ?? 0,
          within: (measure: number) => stretches?.within(measure) ?? [],
          lateKeysIn: (measure: number) => lateKeys[measure] ?? [],
        },
        strikesKit: part.kit.size > 0,
      }
    }),
    warnings,
  )
}

/** The time signatures each part changes the score to, by part and measure. */
type TimeChanges = readonly (readonly (TimeSignature | undefined)[])[]

/** Settles the time signatures the parts state against each other. */
function settleTimes(readings: readonly PartReading[], warnings: WarningCollector): TimeChanges {
  const held = readings.map((reading) => reading.held.map(({ time }) => time))
  const changes = changesToScore(
    TIME,
    readings.map(({ globals }, part) =>
      globals.map(({ time }, at) => ({ stated: time, held: held[part]?.[at] !== undefined })),
    ),
  )
  held.forEach((times, part) => {
    reportMoved(TIME, times, changes[part] ?? [], warnings)
  })
  return changes
}

/**
 * Merges what the parts state for the score's measures, and settles the
 * multi-measure rests, the jumps and the playback tempos on them.
 */
function settleGlobalMeasures(
  readings: readonly PartReading[],
  keys: ReturnType<typeof settleKeysAcrossParts>,
  timeChanges: TimeChanges,
  { warnings, path }: ScoreContext,
): GlobalMeasure[] {
  const merged: ReadGlobalMeasure[] = []
  // What the parts before state, with the time signatures that only restate the score's.
  let statedTimes: readonly Pick<ReadGlobalMeasure, 'time'>[] = []
  const ends = (readings[0]?.ends ?? []).map((_, index) =>
    longest(readings.map((reading) => reading.ends[index] as Fraction)),
  )
  readings.forEach(({ element, globals: read, part, ends: partEnds }, index) => {
    const globals = marksAtScoreEnds(read, partEnds, ends)
    const differences = timeDifferences(statedTimes, globals)
    statedTimes = globals.map(({ time }, at) => ({ time: statedTimes[at]?.time ?? time }))
    mergeGlobalMeasures(
      merged,
      globals,
      children(element, 'measure'),
      part.id,
      {
        ...(keys.parts[index] as KeysAcrossParts),
        keys: keys.keys,
        times: timeChanges[index] ?? [],
        timeDifferenceAt: (at) => differences[at],
      },
      warnings,
    )
  })
  settleMultimeasureRests(
    merged,
    readings.map(({ part, globals }) => ({
      id: part.id,
      rests: globals.map((measure) => measure.multimeasureRest),
      measures: part.measures,
    })),
    warnings,
  )
  const globalMeasures = settleJumps(
    joinSignsAtBarlines(merged, ends),
    readings.map((reading) => reading.undrawn),
    warnings,
    path,
  )

  for (const reading of readings) {
    reportSoundTempos(reading.soundTempos, globalMeasures, warnings)
  }
  return globalMeasures
}

/** Reports a part the part list groups and the score never writes. */
function reportUnwrittenParts(
  partList: PartList,
  readings: readonly PartReading[],
  warnings: WarningCollector,
): void {
  const written = new Set(readings.map((reading) => reading.part.id))
  // Only a grouping draws a staff for each part it names, so only there is a
  // part the score never writes a staff that is not drawn.
  for (const [id, scorePart] of partList.grouping.length > 0 ? partList.scoreParts : []) {
    if (written.has(id)) continue
    warnings.add(
      'unresolved:part-id',
      `The part list names part "${id}", but the score never writes it, ` +
        'so no staff of it is drawn.',
      { part: id },
      scorePart,
    )
  }
}

/**
 * Where each instrument of a part flips to the enharmonic key signature, if it
 * does.
 */
type KeyFlips = KeysAcrossParts['flips']

/** The parts, with each transposed part respelled past its flip point. */
function respellParts(
  readings: readonly PartReading[],
  flips: readonly KeyFlips[],
  concertKeys: readonly number[],
): ReadPart[] {
  return readings.map(({ part, instruments }, index) => {
    const flipAt = flips[index]?.[0]
    // The parts of a split part are spelled once it is split.
    if (instruments !== undefined || flipAt === undefined || !part.transposition) return part
    return {
      ...part,
      transposition: { ...part.transposition, keyFifthsFlipAt: flipAt },
      measures: respellPastFlip(part.measures, part.transposition, flipAt, concertKeys),
    }
  })
}

/** Settles which staves each system hides, and what each staff is labeled with. */
function settleStaffDrawing(
  score: ReadScore,
  readings: readonly PartReading[],
  warnings: WarningCollector,
): ReadScore {
  const hiddenStaves = hiddenBySystem(
    score,
    readings.map((reading) => ({
      hidden: reading.hiddenStaves,
      split: reading.instruments !== undefined,
    })),
    warnings,
  )
  const staffLabels = labelsBySystem(
    score,
    readings.map(({ nameChanges }) => nameChanges),
    warnings,
  )
  return {
    ...score,
    ...(hiddenStaves.size > 0 ? { hiddenStaves } : {}),
    ...(staffLabels.size > 0 ? { staffLabels } : {}),
  }
}

/** Splits each part that changes instrument into a part for each. */
function splitByInstrument(
  score: ReadScore,
  readings: readonly PartReading[],
  flips: readonly KeyFlips[],
  concertKeys: readonly number[],
  warnings: WarningCollector,
): ReadScore {
  const splits = readings.map(
    ({ instruments }, index) => instruments && { ...instruments, flips: flips[index] ?? [] },
  )
  return splitParts(score, splits, concertKeys, warnings)
}

/**
 * Settles what depends on which event follows another: the ties that end on
 * the next event, and the grace notes a mark is on.
 */
function settleNoteOrder(parts: readonly ReadPart[]): Part[] {
  return parts.map((part) => ({
    ...part,
    measures: markNextNotes(part.measures.map(withSettledPlaces)),
  }))
}

/** The measure of the model, with each mark on the note MNX states for it. */
function withSettledPlaces(measure: ReadPartMeasure): Measure {
  return {
    ...measure,
    dynamics: measure.dynamics.map(({ graceIndex, ...dynamic }): Dynamic => ({
      ...dynamic,
      ...settleGraceIndex(graceIndex),
    })),
    ottavas: measure.ottavas.map(({ graceIndex, ...ottava }) => ({
      ...ottava,
      ...settleGraceIndex(graceIndex),
    })),
    texts: measure.texts.map(({ graceIndex, ...text }) => ({
      ...text,
      ...settleGraceIndex(graceIndex),
    })),
  }
}

/**
 * Renames every part id MNX cannot state, the converter generates for
 * something else, or a part before it already holds. The parts and the
 * grouping's staves are the only places the model refers to a part by id.
 * Generated names run p1, p2, ... skipping any id a part already holds. The
 * counter only rises, so no generated name is reached twice. A generated name
 * is never one GENERATED_ID_PATTERN matches.
 *
 * The grouping names a part list entry, which is the first part holding its
 * id, so a later part sharing the id is drawn after the listed parts.
 */
function renamePartIds(
  score: ReadScore,
  readings: readonly PartReading[],
  warnings: WarningCollector,
): ReadScore {
  const seen = new Set<string>()
  const failing = readings.flatMap(({ part, element }, index) => {
    const shared = seen.has(part.id)
    seen.add(part.id)
    const invalid = !MNX_ID_PATTERN.test(part.id) || GENERATED_ID_PATTERN.test(part.id)
    return shared || invalid ? [{ part, element, index, shared }] : []
  })

  const taken: ReadonlySet<string> = seen
  const byPosition = new Map<number, string>()
  const firstRenames = new Map<string, string>()
  const sharing: string[] = []
  let counter = 0
  for (const { part, element, index, shared } of failing) {
    let generated: string
    do {
      counter += 1
      generated = renamedId('part', counter)
    } while (taken.has(generated))
    byPosition.set(index, generated)
    if (shared) {
      sharing.push(generated)
      warnings.add(
        'inconsistent:part-id',
        `A part before this one has the id "${part.id}" too, and MNX names each part ` +
          `once. This part is renamed ${generated}, and takes the part list's details ` +
          `for "${part.id}".`,
        { part: part.id },
        element,
      )
      continue
    }
    firstRenames.set(part.id, generated)
    warnings.add(
      'unrepresentable:part-id',
      MNX_ID_PATTERN.test(part.id)
        ? `The part id "${part.id}" is shaped like the ids the converter gives ` +
            `${GENERATED_ID_KINDS}, and MNX states them all the same way, so the ` +
            `part is renamed ${generated}.`
        : `The part id "${part.id}" does not fit MNX's id, which is 1 to 256 printable ` +
            `ASCII characters, so the part is renamed ${generated}.`,
      { part: part.id },
      element,
    )
  }

  const grouping = renameGroupingParts(score.grouping, firstRenames)
  return {
    ...score,
    parts: score.parts.map((part, index) => {
      const renamed = byPosition.get(index)
      return renamed === undefined ? part : { ...part, id: renamed }
    }),
    grouping:
      grouping.length === 0
        ? grouping
        : [...grouping, ...sharing.map((part): GroupingItem => ({ kind: 'part', part }))],
  }
}

/** The grouping with every renamed part renamed in its staves too. */
function renameGroupingParts(
  items: readonly GroupingItem[],
  renames: ReadonlyMap<string, string>,
): GroupingItem[] {
  return items.map((item) => {
    if (item.kind === 'part') {
      const renamed = renames.get(item.part)
      return renamed === undefined ? item : { ...item, part: renamed }
    }
    return { ...item, content: renameGroupingParts(item.content, renames) }
  })
}

// MNX requires every part to have as many measures as the score. Each part is
// held to the one before it, so the first that differs is named.
function requireEqualMeasureCounts(parts: readonly XmlElement[], path: DocumentPath): void {
  parts.forEach((part, index) => {
    const before = parts[index - 1]
    if (before === undefined) return
    const found = children(part, 'measure').length
    const expected = children(before, 'measure').length
    if (found === expected) return
    const id = requireAttribute(part, 'id', path)
    throw new MusicXMLError(
      `Part ${id} has ${String(found)} measures where part ` +
        `${requireAttribute(before, 'id', path)} has ${String(expected)}. ` +
        'MNX requires every part to have as many measures as the score.',
      { path: [...path, `part ${id}`], line: part.line },
    )
  })
}

// MNX treats a sequence that runs past the time signature in force as an
// error. The score's time signature is the one in force, not the part's. The
// length is the converted sequence's, which runs longer than the source's
// where a written value or a tuplet's ratio is converted over a <duration>.
function requireMeasuresWithinTime(
  readings: readonly PartReading[],
  timeChanges: TimeChanges,
): void {
  const times = scoreTimesInForce(timeChanges)
  for (const reading of readings) {
    reading.extents.forEach(({ lasts, path, line }, index) => {
      const time = times[index]
      if (time === undefined || compareFractions(lasts, lengthOfTime(time)) <= 0) {
        return
      }
      throw new MusicXMLError(
        `This measure converts to ${describeLength(lasts)}, past the ` +
          `${String(time.count)}/${String(time.unit)} ${boundBy(time, readings, timeChanges, reading, index)}. ` +
          'MNX treats a measure that runs past its time signature as an error.',
        { path, line },
      )
    })
  }
}

/**
 * Says whose time signature a measure of a part is held to: its own, or else the
 * one in force in the score, from the measure and the part that state it. MNX
 * keeps a time signature in force through a measure written senza misura.
 */
function boundBy(
  time: TimeSignature,
  readings: readonly PartReading[],
  timeChanges: TimeChanges,
  part: PartReading,
  index: number,
): string {
  const own = part.ownTimes[index]?.inForce
  if (own && sameMeter(own, time)) return 'its time signature allows'
  // The last measure each part states one at.
  const stating = timeChanges.map((changes) =>
    Math.max(...changes.slice(0, index + 1).flatMap((time, at) => (time ? [at] : []))),
  )
  const from = Math.max(...stating)
  const source = readings[stating.indexOf(from)] as PartReading
  const measure = source.extents[from]?.path.at(-1) as string
  return `in force from ${measure}${source === part ? '' : ` of part ${source.part.id}`}`
}

function readPart(
  { element, times, ownTimes }: TimedPart,
  partList: PartList,
  ahead: ScoreAhead,
  shared: SharedState,
  score: ScoreContext,
): PartReading {
  // Required by MusicXML, and what ties a part to its name and to every
  // warning reported against it.
  const id = requireAttribute(element, 'id', score.path)
  const context = new PartContext(score, id)
  if (partList.listed.size > 0 && !partList.listed.has(id)) {
    context.report(
      'unresolved:part-id',
      `The part list has no entry for part "${id}".`,
      element,
      'id',
    )
  }

  reportUnreadText(element, context)

  const names = { name: partList.names.get(id), shortName: partList.shortNames.get(id) }
  const state = newPartState(
    {
      ...shared,
      names: new NameChanges(names),
      marks: new MeasureMarks(
        times.map((time) => time && lengthOfTime(time)),
        ahead.pickups,
        ahead.systems,
      ),
      sounds: partList.soundsByInstrument.get(id) ?? new Map(),
    },
    voiceNames(element),
    hasSeveralStaves(element),
    ahead.endings,
  )
  const collectors: MeasureCollectors = {
    endings: new Endings(),
    repeatsAcrossEdges: new RepeatsAcrossEdges(),
    measureRepeats: new MeasureRepeats(),
    directionVoices: new DirectionVoices(),
  }
  const readings = readMeasures(
    { element, times, ownTimes },
    ahead.times,
    state,
    collectors,
    context,
  )
  const transposition = state.transposition.finish(context.warnings)
  settleMeasures(readings, state, collectors, context)
  const measures = readings.map(({ measure }) => withSettledMarks(measure, state))

  return {
    instruments: settleInstruments(measures, state, context.warnings),
    hiddenStaves: state.hiddenStaves,
    nameChanges: state.names,
    part: {
      id,
      ...names,
      staves: state.staves.most,
      kit: state.kit.components,
      transposition,
      measures,
    },
    element,
    ownTimes,
    globals: readings.map((reading) => reading.global),
    lateKeys: readings.map((reading) => reading.lateKeys),
    held: readings.map((reading) => reading.held),
    soundTempos: readings.map((reading) => reading.soundTempos),
    undrawn: readings.map((reading) => reading.undrawn),
    ends: readings.map((reading) => reading.end),
    extents: readings.map(extentOf),
  }
}

/** Reads the measures of a part in document order. */
function readMeasures(
  { element, times, ownTimes }: TimedPart,
  scoreTimes: ScoreAhead['times'],
  state: PartState,
  collectors: MeasureCollectors,
  context: PartContext,
): MeasureReading[] {
  const placed = placeAttributes(element)
  return children(element, 'measure').map((measure, index, all) => {
    state.transposition.startMeasure(placed[index] ?? [])
    // A time signature stated at the start after a <backup> stands where the
    // measure begins, so the notes written before it are measured against it.
    // A part stating no time signature, or one stating it is unmetered, runs to
    // the barline the score states.
    state.time = times[index]
    state.ownTime = ownTimes[index]?.inForce
    const neighbors = { previous: index > 0, next: index < all.length - 1 }
    return readMeasure(measure, index, neighbors, state, collectors, scoreTimes[index], context)
  })
}

/**
 * Settles what the measures of a part gather. It is settled once the whole part
 * is in, because the document's order is not the music's and an end can be
 * measures from its start. What stays unsettled is reported.
 *
 * The order matters. state.spanners adds hairpins, octave shifts and texts to
 * the measures. directionVoices then drops the voices that these and the
 * other marks do not need. RestatedMarks runs after both, because two marks
 * can be the same only once their voices are dropped. The order is also that
 * of the warnings about one element.
 */
function settleMeasures(
  readings: readonly MeasureReading[],
  state: PartState,
  collectors: MeasureCollectors,
  context: PartContext,
): void {
  const settling: readonly PartCollector[] = [
    state.spanners,
    state.slurs,
    state.ties,
    state.signatures,
    state.graceColors,
    state.melismaLines,
    ...Object.values(collectors),
    new RestatedMarks(),
    new MultimeasureRests(),
  ]
  for (const collector of settling) collector.finish(readings, context)
}

/** The measure with what the part settled on its events: their ties, slurs and grace colors. */
function withSettledMarks(
  measure: ReadPartMeasure,
  { ties, slurs, graceColors }: PartState,
): ReadPartMeasure {
  const sequences = changeEvents(
    measure.sequences,
    (event) =>
      changeNotes({ ...event, slurs: slurs.slursOf(event.id) }, (note) => ({
        ...note,
        ties: ties.tiesOf(note.id),
      })),
    (group) => {
      const color = graceColors.colorOf(group)
      return color === undefined ? group : { ...group, color }
    },
  )
  return { ...measure, sequences }
}

/** The instruments a part is split into, where it changes between them and can be split. */
function settleInstruments(
  measures: readonly ReadPartMeasure[],
  state: PartState,
  warnings: WarningCollector,
): PlayedInstruments | undefined {
  const splitBy = (played: PlayedInstruments | undefined) => played && splitAt(measures, played)
  const byInstrument = splitBy(state.instruments.byInstrument())
  const instruments = byInstrument ?? splitBy(state.instruments.byTransposition())
  state.instruments.reportHeld(byInstrument, warnings)
  if (!instruments) state.transposition.reportChanges(warnings)
  return instruments
}

/** How long the longest sequence of a measure lasts, and where the measure is. */
function extentOf({ measure, path, line }: MeasureReading): MeasureExtent {
  const lasts = longest(measure.sequences.map((sequence) => writtenLengthOf(sequence.content)))
  return { lasts, path, line }
}

function longest(lengths: readonly Fraction[]): Fraction {
  return lengths.reduce(
    (most, length) => (compareFractions(length, most) > 0 ? length : most),
    fraction(0),
  )
}

const ECHO_TOLERANCE = 0.01

/**
 * Reports every <sound tempo> the part states that no drawn metronome mark
 * echoes. A <sound tempo> is playback: where a mark at the same point states
 * the same tempo, the two say one thing and the mark is the one drawn, so the
 * echo is passed over. Anything else is a playback tempo of its own, which
 * MNX has no way to state without drawing a mark the source never drew.
 *
 * Decided here, once every part has been read, because the mark can be
 * written after the <sound> that echoes it and can be drawn by another part.
 *
 * The two tempos are compared as quarter notes per minute, which is what
 * MusicXML's tempo attribute counts. A mark of a dotted quarter at 72 and a
 * <sound tempo> of 108 are one statement; one of 110 is another.
 *
 * Some editors write the echo rounded, as 70.0002 for a mark of 70, or to two
 * decimals where the mark's tempo has more. Tempos closer than
 * ECHO_TOLERANCE are one statement.
 */
function reportSoundTempos(
  soundTempos: readonly (readonly SoundTempo[])[],
  globalMeasures: readonly GlobalMeasure[],
  warnings: WarningCollector,
): void {
  soundTempos.forEach((measureTempos, index) => {
    for (const sound of measureTempos) {
      const { bpm } = sound
      const echoed =
        bpm !== undefined &&
        (globalMeasures[index]?.tempos ?? []).some(
          (tempo) =>
            compareFractions(tempo.position, sound.position) === 0 &&
            Math.abs(quarterNotesPerMinute(tempo) - bpm) < ECHO_TOLERANCE,
        )
      if (echoed) continue
      const loss = attributeLoss('sound', 'tempo')
      warnings.add(
        loss.code,
        `The "tempo" of a <sound> ${loss.ending}`,
        sound.context,
        sound.element,
        'tempo',
      )
    }
  })
}

/**
 * A drawn mark's tempo counted in quarter notes, the unit a <sound tempo>
 * states. The beat is a fraction of a whole note, so four of them make a
 * quarter: a dotted quarter is 3/8, and 3/8 * 4 is the 1.5 quarters it lasts.
 */
function quarterNotesPerMinute(tempo: Tempo): number {
  const beat = lengthOf(tempo.value)
  return (tempo.bpm * beat.num * 4) / beat.den
}

function readMeasure(
  element: XmlElement,
  index: number,
  neighbors: Neighbors,
  state: PartState,
  collectors: MeasureCollectors,
  scoreTime: TimeSignature | undefined,
  part: PartContext,
): MeasureReading {
  const label = measureLabel(element)
  const context = new MeasureContext(part, index, label)
  if (label === undefined) reportMeasureLabel(element, context)
  // The measure element is walked child by child below rather than through
  // one reader, so its own attributes and text are swept here: the label
  // above read the number, and anything else (implicit, non-controlling) is a
  // loss.
  reportUnreadAttributes(element, context)
  reportUnreadText(element, context)

  const clefs: Stated<ReadClef>[] = []
  const staffConfigs: Stated<ReadStaffConfig>[] = []
  const signatures = new MeasureSignatures(state, context)
  const { dynamics, texts, tempos, soundTempos } = state.marks.of(index)
  const undrawn: Stated<UndrawnSign>[] = []
  const segnos: Stated<ReadSign>[] = []
  const codas: Stated<ReadSign>[] = []
  const fines: Stated<ReadFine>[] = []
  const jumps: Stated<ReadJump>[] = []
  const multimeasureRests: Stated<number>[] = []
  const measureRepeats: MeasureRepeatReading[] = []
  let systemBreak = false
  let pageBreak = false
  let barline: Stated<BarlineType> | undefined
  let repeatStart = false
  let repeatEnd: Stated<RepeatEnd> | undefined
  let fermata: Stated<Fermata> | undefined

  const scoreSignature = scoreTime && lengthOfTime(scoreTime)
  const builder = new MeasureBuilder(
    state.carried,
    soundingVoices(element),
    state.lines,
    new RepeatedRests(element),
    measureEnds(element, state.divisions?.value, scoreSignature),
  )

  let noteStart = builder.position()
  let markStart = noteStart
  const notes = chordNotesOf(element)
  const graceMarks = new GraceMarks()
  const atBarline = new MarksAtBarline()
  const takeMarks = (
    reading: Pick<DirectionReading, 'dynamics' | 'texts' | 'voice'>,
    drawnIn: number,
  ): void => {
    const marks = state.marks.of(drawnIn)
    marks.dynamics.push(...reading.dynamics)
    marks.texts.push(...reading.texts)
    collectors.directionVoices.add(drawnIn, reading.voice)
  }

  // Walked in document order, because MusicXML states a measure as one stream
  // with a cursor running through it: what a <note> means depends on the
  // <backup> before it, and on the <divisions> in force by the time it is
  // reached. A measure may carry more than one <attributes> for that reason.
  for (const found of element.children) {
    const note = notes.get(found)
    if (note) {
      // A note of a chord starts where the chord does.
      if (note === note.chord.first) {
        noteStart = builder.position()
        markStart = builder.markedAt()
        state.transposition.moveTo(noteStart, found)
      }
      state.instruments.reach(state.transposition.inForce)
      atBarline.move()
      readNote(note, state, builder, context)
      state.instruments.sound(noteStart, builder.position())
      const reading = readNoteDynamics(note.element, markStart, state, context)
      graceMarks.add(found, [...reading.dynamics, ...reading.texts])
      takeMarks(reading, index)
      note.element.reportUnread(context)
      continue
    }

    // Each reader records what it reads out of the element, and reports the
    // rest once it is done. Built here rather than inside, so a reader that
    // returns early down one of its paths still has everything it passed over
    // reported.
    const reader = new ElementReader(found)

    switch (found.name) {
      case 'attributes': {
        const reading = readAttributes(reader, state, builder.markedAt(), context)
        const place: GracedMark = {}
        // MNX states a string tuning for every staff of the part.
        graceMarks.addBeforeNext([place, ...reading.tunings], undefined)
        for (const { value: placed } of [...reading.clefs, ...reading.staffConfigs]) {
          graceMarks.addBeforeNext([placed], placed.staff ?? 1)
        }
        signatures.add(reading, builder.position(), place)
        clefs.push(...reading.clefs)
        staffConfigs.push(...reading.staffConfigs)
        multimeasureRests.push(...reading.multimeasureRests)
        measureRepeats.push(...reading.measureRepeats)
        break
      }

      case 'direction': {
        const reading = readDirection(reader, (offset) => builder.markedAt(offset), state, context)
        graceMarks.addBeforeNext(reading.atCursor, reading.staff)
        atBarline.add(reading.atCursor)
        for (const stop of reading.wedgeStops) stop.graceNotesBefore = graceMarks.written
        takeMarks(reading, reading.measure)
        const marks = state.marks.of(reading.measure)
        marks.tempos.push(...reading.tempos)
        marks.soundTempos.push(...reading.soundTempos)
        segnos.push(...reading.segnos)
        codas.push(...reading.codas)
        fines.push(...reading.fines)
        jumps.push(...reading.jumps)
        undrawn.push(...reading.undrawn)
        break
      }

      case 'barline': {
        const reading = readBarline(reader, builder.markedAt(), neighbors, context)
        collectors.repeatsAcrossEdges.add(index, reading.acrossEdge)
        // readBarline only returns a style for the closing edge, so two styles
        // here are two claims about the same line, not a left and right pair.
        // A restatement of the same style is not a disagreement.
        if (barline && reading.barline && reading.barline.value !== barline.value) {
          context.report(
            'inconsistent:barline',
            'Two barlines close this measure with different styles. The first is the ' +
              'one converted.',
            found,
          )
        }
        // The same holds for each mark: a second statement that differs is a
        // second claim about the one mark MNX states on the measure.
        const reportSecond = <T extends { element: XmlElement }>(
          name: string,
          first: T | undefined,
          second: T | undefined,
          same: (a: T, b: T) => boolean,
        ): void => {
          if (first === undefined || second === undefined || same(first, second)) return
          context.report(
            'inconsistent:barline',
            `Two barlines of this measure state different ${name}s. The first is the one ` +
              'converted.',
            second.element,
          )
        }
        reportSecond('repeat', repeatEnd, reading.repeatEnd, (a, b) =>
          sameRepeatEnd(a.value, b.value),
        )
        reportSecond('fermata', fermata, reading.fermata, (a, b) => sameFermata(a.value, b.value))
        barline ??= reading.barline
        repeatStart ||= reading.repeatStart
        repeatEnd ??= reading.repeatEnd
        collectors.endings.add(index, reading.endingStart, reading.endingStop)
        fermata ??= reading.fermata
        // Collected with the signs the directions read, so a sign stated
        // twice over is settled in one place for both forms.
        if (reading.segno) segnos.push(reading.segno)
        if (reading.coda) codas.push(reading.coda)
        const signs = [reading.segno, reading.coda].flatMap((sign) => sign?.value ?? [])
        graceMarks.addBeforeNext(signs, undefined)
        atBarline.add(signs)
        if (reading.signsTheEnd) atBarline.drawSign()
        break
      }

      case 'print': {
        const reading = readPrint(reader, context)
        state.names.read(reader, index, context.location)
        systemBreak ||= reading.systemBreak
        pageBreak ||= reading.pageBreak
        break
      }

      // A <sound tempo> at the same point and tempo as a <metronome> the score
      // draws is that mark's playback echo, and is not reported. Any other is. Which
      // it is waits until every part is read, because the mark can be written
      // after the <sound> or by another part.
      case 'sound': {
        const position = builder.markedAt()
        const reading = readSound(reader, position, state.instruments, context)
        const marks = reading.fine ? [reading.fine, ...reading.jumps] : reading.jumps
        graceMarks.addBeforeNext(marks, undefined)
        atBarline.add(marks)
        if (reading.fine) fines.push({ value: reading.fine, element: found })
        jumps.push(...reading.jumps.map((jump) => ({ value: jump, element: found })))
        if (reading.tempo) soundTempos.push(reading.tempo)
        undrawn.push(...soundSigns(reading, found))
        break
      }

      // Both only move the cursor: <backup> against the flow of the measure,
      // <forward> with it. The skipped time draws nothing, so the <voice> and
      // the <staff> it is in lose nothing.
      case 'backup':
      case 'forward': {
        reader.skip('voice', 'staff')
        const by = requireDuration(reader, state, context)
        graceMarks.move()
        atBarline.move()
        builder.shift(found.name === 'backup' ? negate(by) : by, context, found)
        break
      }

      default: {
        const loss = elementLoss(found.name)
        context.report(loss.code, `<${found.name}> ${loss.ending}`, found)
        continue
      }
    }

    reader.reportUnread(context)
  }

  state.transposition.settleMeasure(context)
  state.hiddenStaves.endMeasure(index, builder.end())
  state.instruments.endMeasure(state.transposition.inForce, element, context.location)
  const { key, lateKeys, time, held } = signatures.settle(builder.end(), scoreTime)
  atBarline.move()
  const end: NavigationMark = {
    location: builder.end(),
    ...(builder.hasGraceNotesAt(builder.end()) ? { graceIndex: 0 } : {}),
  }
  const jumpsRead = atBarline.settle(jumps, end)
  const jump = onePerMeasure(
    jumpsRead,
    'jump',
    (found) => found.sound,
    context,
    (first, other) => first.sound !== other.sound,
  )
  // A segno beside a D.S. and a coda beside a to-coda jump draw the jump,
  // and go with it. Where the measure has no other sign, the kept jump's
  // drawing stays, for the score to settle once its jumps are known.
  const oneSign = (kind: UndrawnSign['kind'], read: readonly Stated<ReadSign>[]) => {
    const found = atBarline.settle(read, end)
    const draws = (jumped: ReadJump | undefined, sign: ReadSign) =>
      jumped !== undefined && drawingOf(jumped, kind, sign) === 'jump'
    const own = found.filter(({ value }) => !jumpsRead.some((each) => draws(each.value, value)))
    const kept = own.length > 0 ? own : found.filter(({ value }) => draws(jump?.value, value))
    const sign = onePerMeasure(kept, kind, undefined, context, drawnDifferently)
    return sign && { ...sign, context: context.location, others: [] }
  }

  // Measured against the time signature the measure opens with, since one
  // stated after its start is the next measure's. The implicit attribute is
  // still a loss as a statement about the numbering, which the sweep above
  // reports.
  const finished = builder.finish(
    {
      anchor: peekAttribute(element, 'implicit') === 'yes' ? 'end' : 'start',
      signature: measureLength(state),
      scoreSignature,
    },
    (length, timeline) => {
      state.spanners.settleSpanCovers(index, length, timeline)
      state.ties.settleMeasure(index, length)
      state.marks.endMeasure(length)
    },
    state.kit.components,
    context,
    element.line,
  )
  state.carried = finished.carried
  collectors.measureRepeats.add(index, measureRepeats)

  return {
    measure: {
      clefs: dedupeClefs(clefs, context),
      staffConfigs: dedupeStaffConfigs(staffConfigs, context),
      stringConfigs: state.tunings.settleMeasure(state.transposition, builder.end(), context),
      // Beams are stated over the measure in MNX rather than on the notes,
      // and each voice is beamed on its own.
      beams: state.openBeams.measure(finished.beamedRuns, context.warnings),
      dynamics,
      arpeggios: finished.arpeggios,
      // Filled in once the whole part has been read.
      ottavas: [],
      texts,
      measureRepeat: undefined,
      sequences: finished.sequences,
    },
    lateKeys,
    held,
    global: {
      key,
      time,
      tempos,
      number: stated(label, element),
      // A light-heavy beside a backward repeat is how the closing sign is
      // drawn, and repeatEnd already draws it, so final is not stated too.
      // Settled here, not per <barline>, because a source can split the style
      // and the repeat across two elements at one edge. Any other style
      // beside the repeat stays.
      barline: repeatEnd !== undefined && barline?.value === 'final' ? undefined : barline,
      repeatStart,
      repeatEnd,
      // Filled in by the part, once the ending's other end has been met.
      ending: undefined,
      fermata,
      segno: oneSign('segno', segnos),
      coda: oneSign('coda', codas),
      fine: onePerMeasure(
        atBarline.settle(fines, end),
        'fine',
        'fine',
        context,
        // A second statement with no color says nothing against the first's.
        (first, other) => !restatesColor(first, other),
      ),
      jump,
      multimeasureRest: oneMultimeasureRest(multimeasureRests, context),
      systemBreak,
      pageBreak,
    },
    soundTempos,
    undrawn,
    end: builder.end(),
    path: context.path,
    line: element.line,
  }
}

/**
 * The one navigation mark of its kind MNX states on a measure. A measure with
 * two of them at different points has no faithful conversion, so the first is
 * kept and the rest reported; two written at the same point are the same mark
 * and lose nothing, unless `differs` says they are drawn as different marks.
 */
function onePerMeasure<T extends NavigationMark>(
  marks: readonly Stated<T>[],
  name: string,
  // The attribute that states the mark. Undefined where the element states it.
  attribute: string | ((mark: T) => string) | undefined,
  context: ReadingContext,
  differs?: (first: T, other: T) => boolean,
): Stated<T> | undefined {
  const first = marks[0]
  if (first === undefined) return undefined
  const kept = first.value
  for (const { value: other, element } of marks.slice(1)) {
    if (compareMarks(other, kept) === 0 && !differs?.(kept, other)) {
      takeGraceIndex(kept, other)
      continue
    }
    context.report(
      'unrepresentable:element',
      `A measure carries more than one ${name}, and MNX states one per measure. ` +
        'The first is the one converted.',
      element,
      typeof attribute === 'function' ? attribute(other) : attribute,
    )
  }
  return first
}

/**
 * Whether two segnos or two codas at the same point are different marks
 * rather than the same mark restated: drawn as different glyphs, or in
 * different colors.
 */
function drawnDifferently(a: ReadSign, b: ReadSign): boolean {
  return a.glyph !== b.glyph || a.color !== b.color
}

/**
 * The one multi-measure rest span MNX can state over a measure. A restated
 * count, as one written per staff, loses nothing; differing counts cannot all
 * be carried, so the first is kept and the disagreement reported.
 */
function oneMultimeasureRest(
  counts: readonly Stated<number>[],
  context: ReadingContext,
): Stated<number> | undefined {
  const first = counts[0]
  if (first === undefined) return undefined
  const differing = counts.find((count) => count.value !== first.value)
  if (differing !== undefined) {
    context.report(
      'unrepresentable:multimeasure-rest',
      'This measure states multi-measure rests of different spans, and MNX states ' +
        'one for the score. The first is the one converted.',
      differing.element,
    )
  }
  return first
}

/**
 * Whether two clefs or two line counts take effect on one staff at one point. One
 * that names no staff is for the first, as MNX reads it.
 */
function atSamePoint(one: ReadClef | ReadStaffConfig, other: ReadClef | ReadStaffConfig): boolean {
  return (one.staff ?? 1) === (other.staff ?? 1) && canShareNote(one, other)
}

/**
 * Drops a clef that another clef replaces at the same point on the same
 * staff, which exporters write when the clef in force is restated after the
 * barline. A clef for grace notes is at another point than one for their note. MNX draws one clef at a point, so the one the following notes
 * obey, which is the last declared, is the one converted.
 */
function dedupeClefs(clefs: readonly Stated<ReadClef>[], context: ReadingContext): Clef[] {
  const values = clefs.map((clef) => clef.value)
  // A voice with no grace notes writes the clef again that another writes among its own.
  for (const plain of values.filter(({ graceIndex }) => graceIndex === undefined)) {
    const same = values.find(
      (other) =>
        other.graceIndex !== undefined && atSamePoint(other, plain) && sameClef(other, plain),
    )
    if (same) takeGraceIndex(plain, same)
  }
  return clefs
    .filter(({ value: clef, element }, index) => {
      const replacing = values.find((later, at) => at > index && atSamePoint(later, clef))
      // Exporters restate the clef a staff already has, which loses nothing.
      // Only a clef the next one replaces is a loss.
      if (replacing && !sameClef(replacing, clef)) {
        context.report(
          'unrepresentable:clef',
          'Two clefs are written at the same point on the same staff, and MNX draws ' +
            'one there. The last is the one converted.',
          element,
        )
      }
      return replacing === undefined
    })
    .map(({ value: kept }) => {
      // The same clef drawn once and hidden once at a point is drawn there.
      const drawn = values.some(
        (other) => atSamePoint(other, kept) && sameClef(other, kept) && !other.hide,
      )
      const { graceIndex, ...clef } = kept
      return { ...clef, hide: clef.hide && !drawn, ...settleGraceIndex(graceIndex) }
    })
}

/**
 * MNX draws a staff one way at a time, so two line counts stated for the same
 * staff at the same point cannot both stand. The last is the one drawn, as it
 * is for a clef.
 */
function dedupeStaffConfigs(
  configs: readonly Stated<ReadStaffConfig>[],
  context: ReadingContext,
): StaffConfig[] {
  return configs
    .filter(({ value: config, element }, index) => {
      const replacing = configs.find(
        ({ value: later }, at) => at > index && atSamePoint(later, config),
      )
      if (replacing) {
        context.report(
          'unrepresentable:staff-config',
          'Two staff line counts are written at the same point on the same staff, and ' +
            'MNX draws one there. The last is the one converted.',
          element,
        )
      }
      return replacing === undefined
    })
    .map(({ value: { graceIndex, ...config } }) => ({
      ...config,
      ...settleGraceIndex(graceIndex),
    }))
}

/**
 * The sign, where it sits on the staff, how it is transposed, whether the
 * transposition is drawn, and the color.
 */
function sameClef(a: ReadClef, b: ReadClef): boolean {
  return (
    a.sign === b.sign &&
    a.staffPosition === b.staffPosition &&
    a.octave?.amount === b.octave?.amount &&
    a.octave?.shown === b.octave?.shown &&
    a.color === b.color
  )
}

/**
 * The number the score gives the measure, when it is one. Scores label split
 * measures "3a" and pickups "0"; the former has no home in MNX.
 */
function measureLabel(element: XmlElement): number | undefined {
  const written = attribute(element, 'number')
  if (written === undefined || !/^\d+$/.test(written)) return undefined
  const value = Number(written)
  return Number.isSafeInteger(value) ? value : undefined
}

/** Reports a label measureLabel cannot read. A measure stating none loses nothing. */
function reportMeasureLabel(element: XmlElement, context: ReadingContext): void {
  const written = attribute(element, 'number')
  if (written === undefined) return
  context.report(
    'unrepresentable:measure-label',
    `The measure label "${written}" is not a whole number of zero or more, which is ` +
      'how MNX numbers a measure, so it is not carried over.',
    element,
  )
}
