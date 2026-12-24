// Writes the score model out as an MNX document. Everything this
// converter knows about MNX's encoding lives at or above this file.
//
// The reader has already resolved MusicXML's ambiguities, so this is a walk
// with a few shape decisions. Optional keys are omitted, not set to null,
// because MNX distinguishes an absent key from a present one.

import { fraction, isZero } from '../fraction.js'
import type { Fraction } from '../fraction.js'
import { countedId } from '../ids.js'
import type {
  AccidentalDisplay,
  Arpeggio,
  Beam,
  Clef,
  Dynamic,
  HiddenStaff,
  Lyric,
  Key,
  KitComponent,
  KitNote,
  Marking,
  Markings,
  Ending,
  Enclosure,
  Event,
  EventRest,
  Fermata,
  FullMeasureRest,
  InstrumentChange,
  GlobalMeasure,
  Measure,
  MeasureText,
  Note,
  NoteMarkings,
  NoteValue,
  Coda,
  Fine,
  GroupingItem,
  Jump,
  Part,
  Pitch,
  Score,
  SpanStop,
  Segno,
  StaffConfig,
  StringConfig,
  NoteValueQuantity,
  Sequence,
  SequenceItem,
  Tempo,
  TextChunk,
  Tie,
} from '../model/score.js'
import type {
  MNXDocument,
  MNXEvent,
  MNXGlobalMeasure,
  MNXNote,
  MNXNoteMarkings,
  MNXNoteValue,
  MNXPart,
  MNXPartMeasure,
  MNXPositionedText,
  MNXPitch,
  MNXPositionedClef,
  MNXPositionedStaffConfig,
  MNXStaffChange,
  MNXInstrumentChange,
  MNXPositionedStringConfig,
  MNXNoteValueQuantity,
  MNXSequence,
  MNXSequenceItem,
  MNXBeam,
  MNXLyricLine,
  MNXLyrics,
  MNXAccidentalDisplay,
  MNXBracketEnclosure,
  MNXDynamic,
  MNXEventMarkings,
  MNXKey,
  MNXKitComponent,
  MNXKitNote,
  MNXMarking,
  MNXEnding,
  MNXFermata,
  MNXCoda,
  MNXFine,
  MNXFullMeasureRest,
  MNXGlobal,
  MNXJump,
  MNXMeasureRhythmicPosition,
  MNXLabelRefType,
  MNXLayoutStaff,
  MNXPage,
  MNXRest,
  MNXRhythmicPosition,
  MNXSegno,
  MNXStaffGroup,
  MNXSystem,
  MNXSystemLayout,
  MNXTempo,
  MNXTextChunkSmufl,
  MNXTextChunkText,
  MNXTie,
} from '../types/mnx.js'

/** The MNX version this converter emits. */
const MNX_VERSION = 1

/** What the one score rendering is called where the caller names none. */
const DEFAULT_SCORE_NAME = 'Score'

/** What a caller can say about the document written. */
export interface WriterOptions {
  /** See `ConversionOptions.scoreName`. */
  scoreName?: string
}

/**
 * The measure ids. MNX states a measure's id on the global measure, and a
 * multi-measure rest, a system, a hairpin or an octave shift points at it.
 * Asking for an id with `of` marks it, and the global block writes only the
 * marked ids.
 */
class MeasureNames {
  readonly #named = new Set<number>()

  /** What a measure at this index goes under, named or not. */
  #id(index: number): string {
    return countedId('measure', index + 1)
  }

  /** The id of the measure at this index, which is written out for it. */
  of(index: number): string {
    this.#named.add(index)
    return this.#id(index)
  }

  /** The id to write on this measure, where anything named it. It does not
   * add to the record, so the global block must be written last. */
  written(index: number): string | undefined {
    return this.#named.has(index) ? this.#id(index) : undefined
  }
}

export function writeMnx(score: Score, options: WriterOptions = {}): MNXDocument {
  const survey = surveyScore(score)
  const layouts = writeLayouts(score)

  // A source can declare that the accidentals it draws, or the beams it
  // writes, are all of them, so a renderer adds none. The declaration holds
  // for a score that beams nothing, so it wins over what the survey finds.
  // Without one, the flag follows what the source wrote.
  const useAccidentalDisplay = score.declaresAccidentals ?? survey.drawsAccidentals
  const useBeams = score.declaresBeams ?? survey.writesBeams
  const useLyricExtenders = score.statesAllLyricExtenders === true

  // Written before the global block, because what they point at is what
  // decides which measures the global block names.
  const names = new MeasureNames()
  // Every part carries its id once a layout is written, so the layout's
  // staff sources have something to point at. The id is written verbatim:
  // the reader renames any part id MNX's id pattern cannot state.
  const parts = score.parts.map((part) =>
    writePart(part, survey.referenced, names, layouts !== undefined, score),
  )
  const scores = writeScores(score, names, layouts, options.scoreName ?? DEFAULT_SCORE_NAME)
  const performers = writePerformers(score, names)
  const measures = score.globalMeasures.map((measure, index) =>
    writeGlobalMeasure(measure, names.written(index)),
  )

  return {
    mnx: {
      version: MNX_VERSION,
      ...(useAccidentalDisplay || useBeams || useLyricExtenders
        ? {
            support: {
              ...(useAccidentalDisplay ? { useAccidentalDisplay: true } : {}),
              ...(useBeams ? { useBeams: true } : {}),
              ...(useLyricExtenders ? { useLyricExtenders: true } : {}),
            },
          }
        : {}),
    },
    global: {
      measures,
      ...writeLyricLines(score),
      ...writeSounds(score),
    },
    ...(layouts ? { layouts: layouts.written } : {}),
    parts,
    ...performers,
    ...scores,
  }
}

/** The ids of the staves that draw a performer's first part, by the part's id. */
type StaffIds = ReadonlyMap<string, readonly string[]>

/**
 * Names the staves that a performer's parts share, for one layout, after the
 * `count` staves the layouts before it name. The staves draw the first part, and
 * staff changes draw the others there.
 */
function performerStaves(score: Score, count: number): StaffIds {
  const ids = new Map<string, string[]>()
  const first = new Set((score.performers ?? []).map(({ parts }) => parts[0]))
  for (const { id, staves } of score.parts) {
    if (!first.has(id)) continue
    ids.set(
      id,
      Array.from({ length: staves }, () => countedId('layoutStaff', (count += 1))),
    )
  }
  return ids
}

function writePerformers(score: Score, names: MeasureNames): Pick<MNXDocument, 'performers'> {
  if (score.performers === undefined) return {}
  const change = ({ part, at }: InstrumentChange): MNXInstrumentChange => ({
    part,
    location: writeMeasurePosition(names, at),
  })
  return {
    performers: score.performers.map(({ name, shortName, parts, instrumentChanges }) => {
      const [first, second, ...rest] = instrumentChanges
      return {
        ...(name !== undefined ? { name } : {}),
        ...(shortName !== undefined ? { shortName } : {}),
        parts: [...parts],
        instrumentChanges: [change(first), change(second), ...rest.map(change)],
      }
    }),
  }
}

/**
 * The staff changes of each system, by the measures the systems start at:
 * each stretch in which a performer plays another part than the first. A
 * staff change ends with its system, so a stretch that runs on is stated
 * again in the next one.
 */
function writeStaffChanges(
  score: Score,
  layouts: Layouts | undefined,
  names: MeasureNames,
  systems: readonly number[],
): MNXStaffChange[][] {
  const written = systems.map((): MNXStaffChange[] => [])
  const last = score.globalMeasures.length
  for (const {
    parts: [first],
    instrumentChanges,
  } of score.performers ?? []) {
    let system = 0
    instrumentChanges.forEach(({ part, at }, index) => {
      while ((systems[system + 1] ?? last) <= at.measure) system += 1
      if (part === first) return
      const end: SpanStop = instrumentChanges[index + 1]?.at ?? {
        measure: last,
        position: fraction(0),
      }
      const runsInto = (start: number) =>
        start < end.measure ||
        (start === end.measure && (!isZero(end.position) || end.graceIndex !== undefined))
      for (let on = system; runsInto(systems[on] ?? last); on += 1) {
        const opens = systems[on] ?? at.measure
        const start = opens > at.measure ? { measure: opens, position: fraction(0) } : at
        const runsOn = end.measure >= (systems[on + 1] ?? last)
        const staves = layouts?.staffIds(systems[on]).get(first) ?? []
        staves.forEach((staff, place) => {
          written[on]?.push({
            staff,
            start: writeMeasurePosition(names, start),
            ...(runsOn ? {} : { end: writeMeasurePosition(names, end) }),
            sources: [{ part, ...(staves.length > 1 ? { staff: place + 1 } : {}) }],
          })
        })
      }
    })
  }
  return written
}

/** Whether the part is written at another pitch than it sounds. */
const movesPitches = ({ transposition }: Part): boolean =>
  transposition !== undefined &&
  (transposition.staffDistance !== 0 || transposition.halfSteps !== 0)

const startsSystem = (measure: GlobalMeasure | undefined): boolean =>
  measure !== undefined && (measure.systemBreak || measure.pageBreak)

const writesPages = (score: Score): boolean =>
  score.performers !== undefined || score.globalMeasures.some(startsSystem)

/**
 * The scores object: one score, written when the source draws a
 * multi-measure rest or states a system or page break, or when the document
 * has a layout, or draws a part at another pitch than it sounds. A staff
 * change stands in a system, so a performer writes the page structure too.
 * Those are the only things this converter states on it.
 *
 * A score is the only thing that can name a layout, so a document with a
 * layout needs one even with nothing else to say.
 */
function writeScores(
  score: Score,
  names: MeasureNames,
  layouts: Layouts | undefined,
  name: string,
): Pick<MNXDocument, 'scores'> {
  const rests = score.globalMeasures.flatMap((measure, index) => {
    if (measure.multimeasureRest === undefined) return []
    return [{ start: names.of(index), duration: measure.multimeasureRest }]
  })

  // Any break writes the whole page structure: the first system of the score
  // is implicit in MusicXML and stated in MNX, so it opens the first page. A
  // page break starts a system of its own, stated or not.
  const pages: MNXPage[] = []
  if (writesPages(score)) {
    const starts = [...score.globalMeasures.keys()].filter(
      (index) => index === 0 || startsSystem(score.globalMeasures[index]),
    )
    const staffChanges = writeStaffChanges(score, layouts, names, starts)
    let systems: MNXSystem[] = []
    starts.forEach((start, index) => {
      if (score.globalMeasures[start]?.pageBreak && systems.length > 0) {
        pages.push({ systems })
        systems = []
      }
      const changes = staffChanges[index] ?? []
      const layout = layouts?.bySystem.get(start)
      systems.push({
        measure: names.of(start),
        ...(layout !== undefined ? { layout } : {}),
        ...(changes.length > 0 ? { staffChanges: changes } : {}),
      })
    })
    pages.push({ systems })
  }

  const useWritten = score.concertPitch !== true && score.parts.some(movesPitches)

  if (rests.length === 0 && pages.length === 0 && layouts === undefined && !useWritten) return {}

  // MNX requires a score name. A work's title names the work, not a score of
  // it, so the caller's name is used, else a placeholder.
  return {
    scores: [
      {
        name,
        ...(layouts !== undefined ? { layout: layouts.score } : {}),
        ...(rests.length > 0 ? { multimeasureRests: rests } : {}),
        ...(pages.length > 0 ? { pages } : {}),
        // MNX reads a score without it as drawn at concert pitch.
        ...(useWritten ? { useWritten } : {}),
      },
    ],
  }
}

/** The layouts of a document, and what each names. */
interface Layouts {
  written: MNXSystemLayout[]
  /** The id of the layout the score is drawn by. */
  score: string
  /** The id of the layout a system is drawn by where it changes a staff, by its first measure. */
  bySystem: ReadonlyMap<number, string>
  /** The ids of the staves in the layout of the system that starts at a measure. */
  staffIds: (start: number | undefined) => StaffIds
}

/** What one layout draws otherwise than the part list states it. */
interface LayoutChanges {
  /** The staves it leaves out, by the part's id. */
  readonly leftOut: ReadonlyMap<string, ReadonlySet<number>>
  /** The labels that stand in place of the part's name, by the part's id. */
  readonly labels: ReadonlyMap<string, string>
}

/**
 * The instrument grouping as a layout: one system layout whose content nests
 * staff groups around staves. Written when the source draws groups, when a
 * performer's parts share a staff, when a system leaves a staff out or labels one
 * by another name, or when any part has more than one staff: parts[i].staves says two staves, but only a
 * layout says they are one braced instrument with connected barlines. A score
 * with none of these gets no layout.
 *
 * The score names the layout that draws every staff by its part's name. A system
 * that hides or relabels staves names one of its own, and the systems that
 * change the same ones share it. A score that states no systems is drawn by one
 * layout throughout.
 */
function writeLayouts(score: Score): Layouts | undefined {
  // The first of a performer's parts has the staff, and the others share it.
  const sharing = new Set((score.performers ?? []).flatMap(({ parts }) => parts.slice(1)))
  const hiding = score.hiddenStaves ?? new Map<number, readonly HiddenStaff[]>()
  const labelling = score.staffLabels ?? new Map<number, ReadonlyMap<string, string>>()
  const changed = new Set([...hiding.keys(), ...labelling.keys()])
  const grouping: readonly GroupingItem[] =
    score.grouping.length > 0
      ? score.grouping
      : sharing.size > 0 || changed.size > 0 || score.parts.some((part) => part.staves > 1)
        ? score.parts
            .filter((part) => !sharing.has(part.id))
            .map((part) => ({ kind: 'part', part: part.id }))
        : []
  if (grouping.length === 0) return undefined

  const parts = new Map(score.parts.map((part) => [part.id, part]))
  const written: MNXSystemLayout[] = []
  const ids = new Map<string, string>()
  const staffIds = new Map<string, StaffIds>()
  let named = 0
  const layoutOf = (
    hidden: readonly HiddenStaff[] = [],
    labels: ReadonlyMap<string, string> = new Map(),
  ): string => {
    const key = JSON.stringify([hidden.map(({ part, staff }) => [part, staff]), [...labels]])
    const existing = ids.get(key)
    if (existing !== undefined) return existing
    const leftOut = new Map<string, Set<number>>()
    for (const { part, staff } of hidden) {
      leftOut.set(part, (leftOut.get(part) ?? new Set()).add(staff))
    }
    const id = countedId('layout', written.length + 1)
    ids.set(key, id)
    const staves = performerStaves(score, named)
    named += [...staves.values()].flat().length
    staffIds.set(id, staves)
    written.push({
      id,
      content: grouping.flatMap((item) =>
        writeGroupingItem(item, parts, staves, { leftOut, labels }),
      ),
    })
    return id
  }
  const paged = writesPages(score)
  const layoutAt = (start: number) => layoutOf(hiding.get(start), labelling.get(start))
  const scoreLayout = paged ? layoutOf() : layoutAt(0)
  const bySystem = new Map(
    paged
      ? [...changed].sort((a, b) => a - b).map((start) => [start, layoutAt(start)] as const)
      : [],
  )
  return {
    written,
    score: scoreLayout,
    bySystem,
    staffIds: (start) =>
      staffIds.get((start !== undefined ? bySystem.get(start) : undefined) ?? scoreLayout) ??
      new Map(),
  }
}

/**
 * Which of a part's names labels its staves. A renderer reads staff labels
 * from the layout, so a staff that names none draws none. MusicXML draws the
 * full name on the first system and the short name after it, which MNX calls
 * auto. The ref is stated even where it is auto.
 */
function labelRefType(part: Part): MNXLabelRefType | undefined {
  if (part.name !== undefined) return part.shortName !== undefined ? 'auto' : 'name'
  return part.shortName !== undefined ? 'shortName' : undefined
}

/** The label of a part's staves: the one the layout gives it, else the part's name. */
function writeLabel(
  part: Part,
  { labels }: LayoutChanges,
  target: { target?: string },
): Pick<MNXStaffGroup, 'label' | 'labelRef'> {
  const label = labels.get(part.id)
  if (label !== undefined) return label === '' ? {} : { label }
  const ref = labelRefType(part)
  return ref !== undefined ? { labelRef: { ref, ...target } } : {}
}

/**
 * The braced group a multi-staff part draws. MusicXML leaves the grand staff
 * implicit; MNX states it, as a braced group labelled with the part's name.
 * The barline style is stated because the schema declares no default for it.
 * "instrument" connects the staves of one part. The label's target is stated
 * because a group has no part of its own to fall back on.
 */
function writeGrandStaff(
  part: Part,
  id: string,
  staffIds: StaffIds,
  changes: LayoutChanges,
): MNXStaffGroup | undefined {
  const staves = Array.from({ length: part.staves }, (_, index) => index).filter(
    (index) => !changes.leftOut.get(id)?.has(index + 1),
  )
  if (staves.length === 0) return undefined
  return {
    type: 'group',
    symbol: 'brace',
    barlineStyle: 'instrument',
    ...writeLabel(part, changes, { target: id }),
    content: staves.map((index) => ({
      type: 'staff',
      ...writeStaffId(staffIds, id, index),
      sources: [{ part: id, staff: index + 1 }],
    })),
  }
}

function writeStaffId(staffIds: StaffIds, part: string, index: number): { id?: string } {
  const id = staffIds.get(part)?.[index]
  return id !== undefined ? { id } : {}
}

function writeGroupingItem(
  item: GroupingItem,
  parts: ReadonlyMap<string, Part>,
  staffIds: StaffIds,
  changes: LayoutChanges,
): (MNXStaffGroup | MNXLayoutStaff)[] {
  if (item.kind === 'part') {
    const part = parts.get(item.part)
    /* v8 ignore next 2 -- the reader prunes every grouping part the score
       does not write, so the map covers the whole grouping. */
    if (part === undefined) throw new Error('A layout staff points at a part the score lacks.')
    if (part.staves > 1) {
      const grandStaff = writeGrandStaff(part, item.part, staffIds, changes)
      return grandStaff ? [grandStaff] : []
    }
    if (changes.leftOut.get(item.part)?.has(1)) return []

    return [
      {
        type: 'staff',
        ...writeStaffId(staffIds, item.part, 0),
        // Without a target, the label is that of the part the staff draws,
        // which a staff change replaces.
        ...writeLabel(part, changes, staffIds.has(item.part) ? { target: item.part } : {}),
        sources: [{ part: item.part }],
      },
    ]
  }
  // A brace group holding one multi-staff part restates the part's own grand
  // staff, and nested, a renderer draws two braces. The two fold into one
  // group, with the source group's label and barline style where it states
  // them. A renderer draws both a label and a labelRef, so the group's own
  // label replaces the part's.
  const only = item.content.length === 1 ? item.content[0] : undefined
  if (item.symbol === 'brace' && only?.kind === 'part') {
    const part = parts.get(only.part)
    if (part !== undefined && part.staves > 1) {
      const grandStaff = writeGrandStaff(part, only.part, staffIds, changes)
      if (grandStaff === undefined) return []
      const { label, labelRef, ...unlabelled } = grandStaff
      // A name the part changes to replaces both.
      const own = changes.labels.has(only.part) ? label : (item.label ?? label)
      return [
        {
          ...unlabelled,
          ...(own !== undefined ? { label: own } : labelRef !== undefined ? { labelRef } : {}),
          ...(item.barlineStyle !== undefined ? { barlineStyle: item.barlineStyle } : {}),
        },
      ]
    }
  }

  const content = item.content.flatMap((inner) =>
    writeGroupingItem(inner, parts, staffIds, changes),
  )
  if (content.length === 0) return []
  return [
    {
      type: 'group',
      ...(item.symbol !== undefined ? { symbol: item.symbol } : {}),
      ...(item.label !== undefined ? { label: item.label } : {}),
      ...(item.barlineStyle !== undefined ? { barlineStyle: item.barlineStyle } : {}),
      content,
    },
  ]
}

/**
 * What can only be known once the whole document is seen: which ids something
 * points at, and whether any accidental is drawn or any beam written. Read off
 * the finished model in one walk.
 */
function surveyScore(score: Score): {
  referenced: ReadonlySet<string>
  drawsAccidentals: boolean
  writesBeams: boolean
} {
  // Only the ids that something points at are written.
  const referenced = new Set<string>()
  let drawsAccidentals = false
  let writesBeams = false

  const walk = (items: readonly SequenceItem[]): void => {
    for (const item of items) {
      if (item.kind === 'tuplet' || item.kind === 'grace' || item.kind === 'multiNoteTremolo') {
        walk(item.content)
        continue
      }
      if (item.kind !== 'event') continue
      for (const slur of item.slurs) {
        for (const id of [slur.target, slur.startNote, slur.endNote]) {
          if (id !== undefined) referenced.add(id)
        }
      }
      for (const lyric of item.lyrics.values()) {
        if (lyric.extender?.target !== undefined) referenced.add(lyric.extender.target)
      }
      if (item.body.kind === 'rest') continue
      for (const note of item.body.notes) {
        for (const tie of note.ties) if (tie.kind === 'target') referenced.add(tie.target)
        if (note.accidentalDisplay?.show) drawsAccidentals = true
      }
      // A kit note is tied the same way, and the note a tie names has to be
      // named in turn whether it carries a pitch or a kit component.
      for (const note of item.body.kitNotes) {
        for (const tie of note.ties) if (tie.kind === 'target') referenced.add(tie.target)
      }
    }
  }
  // A beam names the events it runs over, so those events have to be named
  // in turn.
  const fromBeams = (beams: readonly Beam[]): void => {
    for (const beam of beams) {
      writesBeams = true
      for (const id of beam.events) referenced.add(id)
      fromBeams(beam.beams)
    }
  }

  for (const part of score.parts) {
    for (const measure of part.measures) {
      fromBeams(measure.beams)
      for (const sequence of measure.sequences) walk(sequence.content)
      // An arpeggio names the two notes it runs between, so those notes have
      // to be named in turn.
      for (const arpeggio of measure.arpeggios) {
        referenced.add(arpeggio.span.start)
        referenced.add(arpeggio.span.end)
      }
    }
  }

  return { referenced, drawsAccidentals, writesBeams }
}

/** The verse lines, written only for more than one of them, or one with metadata. */
function writeLyricLines({
  lyricLines: [first, ...rest],
  lyricLineMetadata: metadata = new Map(),
}: Score): Partial<Pick<MNXGlobal, 'lyrics'>> {
  if (first === undefined || (rest.length === 0 && metadata.size === 0)) return {}
  return {
    lyrics: {
      lineOrder: [first, ...rest],
      ...(metadata.size > 0 ? { lineMetadata: Object.fromEntries(metadata) } : {}),
    },
  }
}

/**
 * The instrument setup, written only when the part list states one. Keyed as
 * the model keys it, which is what a kit component names to say what plays it.
 */
function writeSounds(score: Score): Partial<Pick<MNXGlobal, 'sounds'>> {
  if (score.sounds.size === 0) return {}
  return {
    sounds: Object.fromEntries(
      [...score.sounds].map(([id, sound]) => [
        id,
        {
          ...(sound.name !== undefined ? { name: sound.name } : {}),
          ...(sound.midiNumber !== undefined ? { midiNumber: sound.midiNumber } : {}),
        },
      ]),
    ),
  }
}

function writeGlobalMeasure(measure: GlobalMeasure, id: string | undefined): MNXGlobalMeasure {
  return {
    // Written only where something points at this measure, as a hairpin's end
    // does.
    ...(id !== undefined ? { id } : {}),
    ...(measure.number !== undefined ? { number: measure.number } : {}),
    ...(measure.key ? { key: writeKey(measure.key) } : {}),
    ...(measure.time
      ? {
          time: {
            count: measure.time.count,
            unit: measure.time.unit,
            ...(measure.time.display ? { display: measure.time.display } : {}),
          },
        }
      : {}),
    ...(measure.tempos.length > 0 ? { tempos: measure.tempos.map(writeTempo) } : {}),
    ...(measure.barline ? { barline: { type: measure.barline } } : {}),
    // Opening a repeat is stated by the key being there.
    ...(measure.repeatStart ? { repeatStart: {} } : {}),
    ...(measure.repeatEnd
      ? {
          repeatEnd:
            measure.repeatEnd.times === undefined ? {} : { times: measure.repeatEnd.times },
        }
      : {}),
    ...(measure.ending ? { ending: writeEnding(measure.ending) } : {}),
    ...(measure.fermata ? { fermata: writeFermata(measure.fermata) } : {}),
    ...(measure.segno ? { segno: writeSegno(measure.segno) } : {}),
    ...(measure.coda ? { coda: writeCoda(measure.coda) } : {}),
    ...(measure.fine ? { fine: writeFine(measure.fine) } : {}),
    ...(measure.jump ? { jump: writeJump(measure.jump) } : {}),
  }
}

function writeSegno(segno: Segno): MNXSegno {
  return {
    // MNX requires a segno to say where it sits, even at the measure's start.
    location: writePosition(segno.location),
    ...(segno.glyph !== undefined ? { glyph: segno.glyph } : {}),
    ...(segno.color !== undefined ? { color: segno.color } : {}),
  }
}

function writeCoda(coda: Coda): MNXCoda {
  return {
    location: writePosition(coda.location),
    ...(coda.glyph !== undefined ? { glyph: coda.glyph } : {}),
    ...(coda.color !== undefined ? { color: coda.color } : {}),
  }
}

function writeFine(fine: Fine): MNXFine {
  return {
    location: writePosition(fine.location),
    ...(fine.color !== undefined ? { color: fine.color } : {}),
  }
}

function writeJump(jump: Jump): MNXJump {
  return { location: writePosition(jump.location), type: jump.type }
}

function writeEnding(ending: Ending): MNXEnding {
  return {
    duration: ending.duration,
    ...(ending.numbers.length > 0 ? { numbers: [...ending.numbers] } : {}),
    // A closed bracket is the ordinary one, so only an open one is stated.
    ...(ending.open ? { open: true } : {}),
    ...(ending.color !== undefined ? { color: ending.color } : {}),
  }
}

function writeTempo(tempo: Tempo): MNXTempo {
  return {
    value: writeNoteValue(tempo.value),
    bpm: tempo.bpm,
    ...(opensMeasure(tempo) ? {} : { location: writePosition(tempo.position, tempo.graceIndex) }),
  }
}

/** Whether a mark is at the start of its measure, before any grace notes, where it needs no position. */
function opensMeasure({ position, graceIndex }: { position: Fraction; graceIndex?: number }) {
  return isZero(position) && graceIndex === undefined
}

function writePosition(position: Fraction, graceIndex?: number): MNXRhythmicPosition {
  return {
    fraction: [position.num, position.den],
    ...(graceIndex !== undefined ? { graceIndex } : {}),
  }
}

function writePart(
  part: Part,
  referenced: ReadonlySet<string>,
  names: MeasureNames,
  withId: boolean,
  { musicFont, concertPitch }: Score,
): MNXPart {
  return {
    ...(withId ? { id: part.id } : {}),
    ...(part.name !== undefined ? { name: part.name } : {}),
    ...(part.shortName !== undefined ? { shortName: part.shortName } : {}),
    // One staff is the default.
    ...(part.staves > 1 ? { staves: part.staves } : {}),
    // MusicXML names the notation font once for the score, MNX per part, so
    // the one font goes on every part.
    ...(musicFont !== undefined ? { smuflFont: musicFont } : {}),
    ...(part.transposition
      ? {
          transposition: {
            interval: {
              halfSteps: part.transposition.halfSteps,
              staffDistance: part.transposition.staffDistance,
            },
            // MNX reads an absent point as a part that never flips, so it is
            // written only for a part that does.
            ...(part.transposition.keyFifthsFlipAt !== undefined
              ? { keyFifthsFlipAt: part.transposition.keyFifthsFlipAt }
              : {}),
            // A concert score can still write a part an octave from where it sounds.
            ...(concertPitch === true && movesPitches(part) ? { prefersWrittenPitches: true } : {}),
          },
        }
      : {}),
    ...(part.kit.size > 0 ? { kit: writeKit(part.kit) } : {}),
    measures: part.measures.map((measure) => writeMeasure(measure, referenced, names)),
  }
}

/**
 * The percussion instruments a part is struck on, keyed by what its kit notes
 * name. MusicXML states where a component sits on every note struck on it and
 * MNX states it once here, which is why the reader gathers them.
 */
function writeKit(kit: ReadonlyMap<string, KitComponent>): Record<string, MNXKitComponent> {
  return Object.fromEntries(
    [...kit].map(([id, component]) => [
      id,
      {
        ...(component.name !== undefined ? { name: component.name } : {}),
        ...(component.sound !== undefined ? { sound: component.sound } : {}),
        staffPosition: component.staffPosition,
      },
    ]),
  )
}

function writeMeasure(
  measure: Measure,
  referenced: ReadonlySet<string>,
  names: MeasureNames,
): MNXPartMeasure {
  return {
    ...(measure.clefs.length > 0 ? { clefs: measure.clefs.map(writeClef) } : {}),
    ...(measure.staffConfigs.length > 0
      ? { staffConfigs: measure.staffConfigs.map(writeStaffConfig) }
      : {}),
    ...(measure.stringConfigs.length > 0
      ? { stringConfigs: measure.stringConfigs.map(writeStringConfig) }
      : {}),
    ...(measure.beams.length > 0 ? { beams: measure.beams.map(writeBeam) } : {}),
    ...(measure.dynamics.length > 0
      ? { dynamics: measure.dynamics.map((dynamic) => writeDynamic(dynamic, names)) }
      : {}),
    // MNX states rolled chords and chords bracketed as struck together in
    // separate lists.
    ...writeArpeggios(measure.arpeggios),
    ...(measure.measureRepeat !== undefined
      ? { measureRepeat: { number: measure.measureRepeat } }
      : {}),
    ...(measure.ottavas.length > 0
      ? {
          ottavas: measure.ottavas.map((ottava) => ({
            position: writePosition(ottava.position, ottava.graceIndex),
            end: writeMeasurePosition(names, ottava.end),
            value: ottava.value,
            ...(ottava.staff !== undefined ? { staff: ottava.staff } : {}),
            ...(ottava.placement !== undefined ? { placement: ottava.placement } : {}),
            ...(ottava.voice !== undefined ? { voice: ottava.voice } : {}),
          })),
        }
      : {}),
    ...(measure.texts.length > 0 ? { text: measure.texts.map(writeText) } : {}),
    sequences: measure.sequences.map((sequence) => writeSequence(sequence, referenced)),
  }
}

function writeText(text: MeasureText): MNXPositionedText {
  const [first, ...rest] = text.chunks
  return {
    text: [writeTextChunk(first), ...rest.map(writeTextChunk)],
    ...(text.type !== undefined ? { type: text.type } : {}),
    position: writePosition(text.position, text.graceIndex),
    ...(text.staff !== undefined ? { staff: text.staff } : {}),
    ...(text.placement !== undefined ? { placement: text.placement } : {}),
    ...(text.voice !== undefined ? { voice: text.voice } : {}),
  }
}

function writeTextChunk(chunk: TextChunk): MNXTextChunkText | MNXTextChunkSmufl {
  return typeof chunk === 'string' ? { text: chunk } : { type: 'smufl', glyphs: [chunk.glyph] }
}

function writeArpeggios(
  arpeggios: readonly Arpeggio[],
): Pick<MNXPartMeasure, 'arpeggios' | 'nonArpeggios'> {
  const rolled = arpeggios.filter((arpeggio) => arpeggio.kind === 'rolled')
  const struck = arpeggios.filter((arpeggio) => arpeggio.kind === 'struck')

  return {
    ...(rolled.length > 0
      ? {
          arpeggios: rolled.map((arpeggio) => ({
            position: writePosition(arpeggio.position),
            span: { ...arpeggio.span },
            direction: arpeggio.direction,
            // No arrowhead is the default, so only its presence is stated.
            ...(arpeggio.arrow ? { arrow: true } : {}),
          })),
        }
      : {}),
    ...(struck.length > 0
      ? {
          nonArpeggios: struck.map((arpeggio) => ({
            position: writePosition(arpeggio.position),
            span: { ...arpeggio.span },
          })),
        }
      : {}),
  }
}

/**
 * A dynamic mark. A hairpin is gradual, and its end names the measure it
 * stops in. An accent states its attack value, the letters around it and
 * any glyphs, and a two-stage accent adds the level it settles to as the
 * residual. MNX reads an unstated accent letter as the "s" and "z" of sfz, so
 * only a letter that differs is written.
 */
function writeDynamic(dynamic: Dynamic, names: MeasureNames): MNXDynamic {
  const position = writePosition(dynamic.position, dynamic.graceIndex)
  const wording = {
    ...(dynamic.prefix !== undefined ? { prefix: dynamic.prefix } : {}),
    ...(dynamic.suffix !== undefined ? { suffix: dynamic.suffix } : {}),
  }
  const where = {
    ...(dynamic.staff !== undefined ? { staff: dynamic.staff } : {}),
    ...(dynamic.placement ? { placement: dynamic.placement } : {}),
    ...(dynamic.voice !== undefined ? { voice: dynamic.voice } : {}),
  }
  switch (dynamic.kind) {
    case 'relative':
      return {
        position,
        type: 'relative',
        relativeValue: dynamic.relativeValue,
        value: dynamic.value,
        ...(dynamic.glyphs ? { glyphs: [...dynamic.glyphs] } : {}),
        ...wording,
        ...where,
      }
    case 'immediate':
      return {
        position,
        type: 'immediate',
        value: dynamic.value,
        ...(dynamic.glyphs ? { glyphs: [...dynamic.glyphs] } : {}),
        ...wording,
        ...where,
      }
    case 'gradual':
      return {
        position,
        type: 'gradual',
        ...wording,
        wedgeType: dynamic.wedge,
        ...(dynamic.value !== undefined ? { value: dynamic.value } : {}),
        end: writeMeasurePosition(names, dynamic.end),
        ...where,
        ...(dynamic.staffEnd !== undefined ? { staffEnd: dynamic.staffEnd } : {}),
      }
    case 'accent':
      return {
        position,
        type: 'accent',
        value: dynamic.value,
        ...(dynamic.residualValue ? { residualValue: dynamic.residualValue } : {}),
        ...(dynamic.accentPrefix !== 's' ? { accentPrefix: dynamic.accentPrefix } : {}),
        ...(dynamic.accentSuffix !== 'z' ? { accentSuffix: dynamic.accentSuffix } : {}),
        ...(dynamic.glyphs.length > 0 ? { glyphs: [...dynamic.glyphs] } : {}),
        ...wording,
        ...where,
      }
  }
}

function writeMeasurePosition(names: MeasureNames, end: SpanStop): MNXMeasureRhythmicPosition {
  const measure = names.of(end.measure)

  return {
    measure,
    position: writePosition(end.position, end.graceIndex),
  }
}

function writeBeam(beam: Beam): MNXBeam {
  return {
    events: [...beam.events],
    ...(beam.beams.length > 0 ? { beams: beam.beams.map(writeBeam) } : {}),
    ...(beam.direction ? { direction: beam.direction } : {}),
  }
}

function writeKey({ fifths, color }: Key): MNXKey {
  return { fifths, ...(color !== undefined ? { color } : {}) }
}

function writeClef(clef: Clef): MNXPositionedClef {
  return {
    clef: {
      sign: clef.sign,
      staffPosition: clef.staffPosition,
      // MNX draws the number of a transposed clef where showOctave is left
      // out, so it is written both ways.
      ...(clef.octave !== undefined
        ? { octave: clef.octave.amount, showOctave: clef.octave.shown }
        : {}),
      ...(clef.hide ? { hide: true } : {}),
      ...(clef.color !== undefined ? { color: clef.color } : {}),
    },
    ...(opensMeasure(clef) ? {} : { position: writePosition(clef.position, clef.graceIndex) }),
    ...(clef.staff !== undefined ? { staff: clef.staff } : {}),
  }
}

function writeStaffConfig(config: StaffConfig): MNXPositionedStaffConfig {
  return {
    config: { lines: config.lines },
    ...(opensMeasure(config)
      ? {}
      : { position: writePosition(config.position, config.graceIndex) }),
    ...(config.staff !== undefined ? { staff: config.staff } : {}),
  }
}

function writeStringConfig(config: StringConfig): MNXPositionedStringConfig {
  const [top, ...rest] = config.strings
  const tuned = (pitch: Pitch) => ({ pitch: writePitch(pitch) })
  return {
    config: { strings: [tuned(top), ...rest.map(tuned)] },
    ...(opensMeasure(config) ? {} : { position: writePosition(config.position) }),
  }
}

function writeSequence(sequence: Sequence, referenced: ReadonlySet<string>): MNXSequence {
  return {
    ...(sequence.voice !== undefined ? { voice: sequence.voice } : {}),
    ...(sequence.staff !== undefined ? { staff: sequence.staff } : {}),
    content: sequence.content.map((item) => writeItem(item, referenced)),
    // A sequence that is a full-measure rest holds no events: the rest is
    // stated on the sequence itself.
    ...(sequence.fullMeasure ? { fullMeasure: writeFullMeasure(sequence.fullMeasure) } : {}),
  }
}

function writeFullMeasure(rest: FullMeasureRest): MNXFullMeasureRest {
  return {
    ...(rest.visualDuration ? { visualDuration: writeNoteValue(rest.visualDuration) } : {}),
    ...(rest.fermata ? { fermata: writeFermata(rest.fermata) } : {}),
    ...writeRest(rest),
  }
}

/** What a rest states whether it is an event or fills its measure. */
function writeRest({ staffPosition, enclosure }: EventRest | FullMeasureRest): MNXRest {
  return {
    ...(staffPosition !== undefined ? { staffPosition } : {}),
    ...(enclosure ? { markings: writeEnclosure(enclosure) } : {}),
  }
}

function writeEnclosure(symbol: Enclosure): { enclosure: MNXBracketEnclosure } {
  return { enclosure: { symbol } }
}

function writeItem(item: SequenceItem, referenced: ReadonlySet<string>): MNXSequenceItem {
  switch (item.kind) {
    // A space is time the voice passes over without sounding. MNX writes a
    // duration as a [numerator, denominator] pair.
    case 'space':
      return { type: 'space', duration: [item.duration.num, item.duration.den] }

    case 'tuplet':
      return {
        type: 'tuplet',
        inner: writeQuantity(item.inner),
        outer: writeQuantity(item.outer),
        content: item.content.map((inner) => writeItem(inner, referenced)),
        ...(item.bracket !== undefined ? { bracket: item.bracket } : {}),
        ...(item.showNumber !== undefined ? { showNumber: item.showNumber } : {}),
        ...(item.showValue !== undefined ? { showValue: item.showValue } : {}),
        ...(item.placement !== undefined ? { placement: item.placement } : {}),
      }

    case 'grace':
      return {
        type: 'grace',
        // Stated both ways, because MNX reads an absent slash as a slash.
        slash: item.slashed,
        // Left out where the source says nothing. MNX then reads the group as
        // taking its time from the note before, its default. MusicXML states
        // no default of its own.
        ...(item.graceType !== undefined ? { graceType: item.graceType } : {}),
        ...(item.color !== undefined ? { color: item.color } : {}),
        content: item.content.map((event) => writeEvent(event, referenced)),
      }

    case 'multiNoteTremolo':
      return {
        type: 'tremolo',
        marks: item.marks,
        outer: writeQuantity(item.outer),
        content: item.content.map((event) => writeEvent(event, referenced)),
      }

    default:
      return writeEvent(item, referenced)
  }
}

function writeQuantity(quantity: NoteValueQuantity): MNXNoteValueQuantity {
  return { duration: writeNoteValue(quantity.value), multiple: quantity.multiple }
}

function writeEvent(event: Event, referenced: ReadonlySet<string>): MNXEvent {
  const { body } = event
  return {
    ...(referenced.has(event.id) ? { id: event.id } : {}),
    ...(event.staff !== undefined ? { staff: event.staff } : {}),
    duration: writeNoteValue(event.value),
    // A rest is marked by the presence of the object, not by a flag; its height
    // rides on it where the source fixed one. What an event sounds is pitches,
    // kit components, or both at once, which is a chord struck across a
    // pitched staff and a kit.
    ...(body.kind === 'rest'
      ? { rest: writeRest(body) }
      : {
          ...(body.kitNotes.length === 0 || body.notes.length > 0
            ? { notes: body.notes.map((note) => writeNote(note, referenced)) }
            : {}),
          ...(body.kitNotes.length > 0
            ? { kitNotes: body.kitNotes.map((note) => writeKitNote(note, referenced)) }
            : {}),
        }),
    ...(event.slurs.length > 0
      ? {
          slurs: event.slurs.map((slur) => ({
            target: slur.target,
            ...(slur.startNote !== undefined ? { startNote: slur.startNote } : {}),
            ...(slur.endNote !== undefined ? { endNote: slur.endNote } : {}),
            ...(slur.side ? { side: slur.side } : {}),
            ...(slur.sideEnd ? { sideEnd: slur.sideEnd } : {}),
            ...(slur.lineType ? { lineType: slur.lineType } : {}),
          })),
        }
      : {}),
    ...(event.stemDirection ? { stemDirection: event.stemDirection } : {}),
    ...(hasMarking(event.markings) ? { markings: writeMarkings(event.markings) } : {}),
    ...(event.fermata ? { fermata: writeFermata(event.fermata) } : {}),
    ...(event.lyrics.size > 0 ? { lyrics: writeLyrics(event.lyrics) } : {}),
  }
}

/** True where the event carries any mark. */
function hasMarking(markings: Markings): boolean {
  return Object.values(markings).some((marking) => marking !== undefined)
}

/** Which side a mark sits on, as MNX states it: left off where unstated. */
function writeMarking(marking: Marking): MNXMarking {
  return marking.placement ? { placement: marking.placement } : {}
}

/**
 * The marks on an event, keyed by name in both the model and MNX. Four of
 * them hold more than which side they sit on, and a caesura states no side.
 * Each is written out separately, because MNX allows no property on a mark
 * beyond the ones it names for that mark.
 */
function writeMarkings(markings: Markings): MNXEventMarkings {
  const { strongAccent, bowDirection, breath, tremolo, caesura } = markings
  const written: MNXEventMarkings = {}

  // The eight that state nothing beyond which side they sit on.
  if (markings.accent) written.accent = writeMarking(markings.accent)
  if (markings.staccato) written.staccato = writeMarking(markings.staccato)
  if (markings.staccatissimo) written.staccatissimo = writeMarking(markings.staccatissimo)
  if (markings.tenuto) written.tenuto = writeMarking(markings.tenuto)
  if (markings.spiccato) written.spiccato = writeMarking(markings.spiccato)
  if (markings.stress) written.stress = writeMarking(markings.stress)
  if (markings.unstress) written.unstress = writeMarking(markings.unstress)
  if (markings.softAccent) written.softAccent = writeMarking(markings.softAccent)

  if (strongAccent) {
    written.strongAccent = {
      ...writeMarking(strongAccent),
      ...(strongAccent.pointing ? { pointing: strongAccent.pointing } : {}),
    }
  }
  // MNX states no bow mark without a direction, and neither does the model.
  if (bowDirection) {
    written.bowDirection = { ...writeMarking(bowDirection), direction: bowDirection.direction }
  }
  if (breath) {
    written.breath = {
      ...writeMarking(breath),
      ...(breath.symbol ? { symbol: breath.symbol } : {}),
    }
  }
  // MNX states no tremolo without a beam count, and neither does the model.
  if (tremolo) written.tremolo = { ...writeMarking(tremolo), marks: tremolo.marks }
  // A caesura states no side.
  if (caesura) {
    written.caesura = {
      ...(caesura.marks ? { marks: caesura.marks } : {}),
      ...(caesura.shape ? { shape: caesura.shape } : {}),
    }
  }

  return written
}

function writeFermata(fermata: Fermata): MNXFermata {
  return {
    ...(fermata.symbol ? { symbol: fermata.symbol } : {}),
    ...(fermata.pointing ? { pointing: fermata.pointing } : {}),
    ...(fermata.placement ? { placement: fermata.placement } : {}),
  }
}

// The model is keyed by line as MNX is, so nothing here can replace a line
// already written.
function writeLyrics(lyrics: ReadonlyMap<string, Lyric>): MNXLyrics {
  const lines: Record<string, MNXLyricLine> = {}
  for (const [line, lyric] of lyrics) {
    lines[line] = {
      text: lyric.text,
      ...(lyric.type ? { type: lyric.type } : {}),
      ...(lyric.extender
        ? {
            extender: lyric.extender.target === undefined ? {} : { target: lyric.extender.target },
          }
        : {}),
    }
  }
  return { lines }
}

function writeNoteValue(value: NoteValue): MNXNoteValue {
  return {
    base: value.base,
    ...(value.dots > 0 ? { dots: value.dots } : {}),
  }
}

/** A note struck on a kit component, which names it in place of a pitch. */
function writeKitNote(note: KitNote, referenced: ReadonlySet<string>): MNXKitNote {
  return {
    ...(referenced.has(note.id) ? { id: note.id } : {}),
    kitComponent: note.component,
    ...(note.staff !== undefined ? { staff: note.staff } : {}),
    ...(note.ties.length > 0 ? { ties: writeTies(note.ties) } : {}),
    ...(note.notehead ? { notehead: { ...note.notehead } } : {}),
    ...(note.enclosure ? { markings: writeEnclosure(note.enclosure) } : {}),
  }
}

function writeNote(note: Note, referenced: ReadonlySet<string>): MNXNote {
  return {
    ...(referenced.has(note.id) ? { id: note.id } : {}),
    pitch: writePitch(note.pitch),
    ...(note.staff !== undefined ? { staff: note.staff } : {}),
    ...(note.ties.length > 0 ? { ties: writeTies(note.ties) } : {}),
    ...(note.accidentalDisplay
      ? { accidentalDisplay: writeAccidental(note.accidentalDisplay) }
      : {}),
    ...(note.diatonicDelta !== undefined ? { written: { diatonicDelta: note.diatonicDelta } } : {}),
    ...(note.markings ? { markings: writeNoteMarkings(note.markings) } : {}),
    ...(note.notehead ? { notehead: { ...note.notehead } } : {}),
    ...(note.tablature ? { tab: { ...note.tablature } } : {}),
  }
}

function writeNoteMarkings({ enclosure, slideIn, slideOut }: NoteMarkings): MNXNoteMarkings {
  return {
    ...(enclosure ? writeEnclosure(enclosure) : {}),
    ...(slideIn ? { slideIn: { type: slideIn } } : {}),
    ...(slideOut ? { slideOut: { type: slideOut } } : {}),
  }
}

function writeTies(ties: readonly Tie[]): MNXTie[] {
  return ties.map((tie) => ({
    ...(tie.kind === 'target'
      ? {
          target: tie.target,
          // Left unsaid for a tie past a rest or another event, which MNX has
          // no type for.
          ...(tie.crossJump
            ? { targetType: 'crossJump' as const }
            : tie.crossVoice
              ? { targetType: 'crossVoice' as const }
              : tie.nextNote
                ? { targetType: 'nextNote' as const }
                : tie.arpeggio
                  ? { targetType: 'arpeggio' as const }
                  : {}),
        }
      : // A let-ring tie has no target: it rings out with no ending note.
        { lv: true }),
    ...(tie.side ? { side: tie.side } : {}),
  }))
}

function writeAccidental(display: AccidentalDisplay): MNXAccidentalDisplay {
  return {
    show: display.show,
    ...(display.enclosure ? writeEnclosure(display.enclosure) : {}),
    ...(display.force ? { force: true } : {}),
  }
}

function writePitch(pitch: Pitch): MNXPitch {
  return {
    step: pitch.step,
    octave: pitch.octave,
    // Zero is the default.
    ...(pitch.alter !== 0 ? { alter: pitch.alter } : {}),
  }
}
