// What the readers of one part share: the running state a measure cannot be
// read without.

import { GraceColors } from './graceColors.js'
import { HiddenStaves } from './hiddenStaves.js'
import type { MeasureMarks } from './measureMarks.js'
import type { NameChanges } from './nameChanges.js'
import type { LyricLines } from '../notation/lyricLines.js'
import { MelismaLines } from '../notation/melismaLines.js'
import type { PitchedClefSign, KitComponent, TimeSignature } from '../../model/score.js'
import type { Fraction } from '../../fraction.js'
import type { XmlElement } from '../../xml/parse.js'
import type { IdGenerator } from '../shared/idGenerator.js'
import { OpenBeams } from '../notation/beams.js'
import { InstrumentChanges } from './instrumentChanges.js'
import { PartLines } from './lines.js'
import { PartTransposition } from './partTransposition.js'
import { lengthOfTime, PartSignatures } from './partSignatures.js'
import { SpannerResolver } from './spanners.js'
import { SlurResolver } from './slurs.js'
import { StringTunings } from './stringTunings.js'
import { TieResolver } from './ties.js'
import type { CarriedOverBarline } from '../notation/tuplets.js'

/**
 * What a note's instrument resolves to: the key the score holds its sound
 * under, and the name to draw beside the component it strikes.
 */
export interface ResolvedSound {
  readonly key: string
  readonly name: string | undefined
}

/**
 * The lines a staff is drawn with where it says nothing, which is what MNX
 * draws when no config names the staff.
 */
export const DEFAULT_STAFF_LINES = 5

/** How many lines a staff of this part is drawn with, as things stand. */
export function staffLinesOf(state: PartState, staff: number | undefined): number {
  return state.staves.lines.get(staff ?? 1) ?? DEFAULT_STAFF_LINES
}

/**
 * A MusicXML staff line, counted from 1 at the bottom of the staff, as the
 * MNX staff position it is drawn at, counted in half spaces from the middle
 * of the staff. The middle of a five-line staff is its third line; of a
 * one-line staff, the line itself; of a two-line staff, the space between
 * the two. So the middle moves with the count.
 */
export function staffPositionOfLine(line: number, lines: number): number {
  return 2 * line - lines - 1
}

/**
 * The clef in force on a staff: its sign, and the staff position its
 * reference pitch sits at. The position, not the MusicXML line, because the
 * two match only for a given line count. Heights read against this clef stay
 * in the frame it was written in.
 */
export interface ClefInForce {
  sign: PitchedClefSign
  staffPosition: number
  /** Octaves the clef is transposed for drawing: -1 for a treble-8. */
  octave: number
}

export interface DivisionsInForce {
  readonly value: Fraction
  /**
   * Whether they are an assumption rather than something the file stated. A
   * written note value can be checked against an assumed duration; a note with
   * no written value cannot, so it is refused.
   */
  readonly assumed: boolean
}

/** The staves of a part, and what is in force on each. */
export interface PartStaves {
  /** How many staves the part is written on, once it says. */
  count: number
  /**
   * The most staves the part has had. MNX states one count for the whole
   * part, so a staff the part drops stays in the output.
   */
  most: number
  /** Whether the part has more than one staff in any measure, read ahead. */
  readonly several: boolean
  /**
   * The clef in force on each staff, keyed by staff number and updated as
   * clefs are read in document order. A rest placed by <display-step> reads
   * its height against the clef on its staff.
   */
  readonly clefs: Map<number, ClefInForce>
  /**
   * How many lines each staff is drawn with, keyed by staff number, for the
   * staves that state a count other than the five MNX draws by default. A
   * config holds until another replaces it, so a measure carries one only
   * where the count changes.
   */
  readonly lines: Map<number, number>
}

/**
 * The percussion kit of a part. MusicXML states a component's staff height on
 * every note struck on it and MNX states it once, so the kit is gathered as the
 * notes are read.
 */
export interface PartKit {
  /**
   * The components this part strikes, in the order its notes first strike
   * them, keyed by what its kit notes name.
   */
  readonly components: Map<string, KitComponent>
  /**
   * Which component the source's own way of telling them apart resolves to:
   * the instrument a note names, or, where it names none, the height it is
   * written at.
   */
  readonly keys: Map<string, string>
}

/**
 * What a part carries from one measure to the next. `<divisions>` is stated
 * once and stays in force until restated, so a measure is not readable on its
 * own.
 */
export interface PartState {
  /** Unset until the source states them, or a duration needs them. */
  divisions: DivisionsInForce | undefined
  /**
   * The time signature the measure being read is measured against, which like
   * <divisions> stays until restated. Set before the measure is walked, to the
   * one timesInForce reads ahead for it, since a statement at the start can
   * follow notes written before a <backup>. A part stating none, or stating
   * it is unmetered, takes the score's.
   */
  time: TimeSignature | undefined
  /**
   * The part's own time signature in the measure being read. Unset where it
   * states none, or states it is unmetered.
   */
  ownTime: TimeSignature | undefined
  /**
   * The <attributes> that open the measure being read although a measure rest
   * is written before them, as timesInForce finds them.
   */
  opening: ReadonlySet<XmlElement>
  /** The early rests of the measure being read, as timesInForce finds them. */
  earlyRests: ReadonlySet<XmlElement>
  staves: PartStaves
  /** Shared across the score, so every id in the document is distinct. */
  ids: IdGenerator
  /** Per part: a hairpin or an octave shift may span measures, but not parts. */
  spanners: SpannerResolver
  /** The same for slurs. */
  slurs: SlurResolver
  /** The same for ties. */
  ties: TieResolver
  /** The melisma lines of the part, which a lyric on a later note can reach. */
  melismaLines: MelismaLines
  /** Shared across the score, whose verse lines run through every part. */
  lyricLines: LyricLines
  /** The key and time signatures the part carries from measure to measure. */
  signatures: PartSignatures
  /** The lines each voice is written in, matched from measure to measure. */
  lines: PartLines
  /**
   * What a note's <instrument> resolves to, keyed as the note names it. A kit
   * component takes its name and its sound from this.
   */
  sounds: ReadonlyMap<string, ResolvedSound>
  kit: PartKit
  /** The instrument transposition, from the part's <transpose>. */
  transposition: PartTransposition
  /** Which instrument plays each measure. */
  instruments: InstrumentChanges
  /** The colors of the part's grace notes, which their groups share. */
  graceColors: GraceColors
  /** The staves the source hides. */
  hiddenStaves: HiddenStaves
  /** The marks the directions state, by the measure each is drawn in. */
  marks: MeasureMarks
  /** The names the part changes to. */
  names: NameChanges
  /** How the strings are tuned, from the part's <staff-tuning>s. */
  tunings: StringTunings
  /** What the last measure hands over its barline to the next. */
  carried: CarriedOverBarline
  /** The beams left open at the barline, which the next measure may join. */
  openBeams: OpenBeams
}

/**
 * How long the measure being read runs, as its time signature states.
 * Unknown until a part states a meter.
 */
export function measureLength(state: PartState): Fraction | undefined {
  return state.time && lengthOfTime(state.time)
}

export function newPartState(
  /** What is known of the part before its measures are read. */
  given: Pick<PartState, 'ids' | 'lyricLines' | 'names' | 'marks' | 'sounds'>,
  /**
   * Every voice name the part's notes state, in any measure. MNX reads one
   * voice name as one line across the score, so a name built for a laid-over
   * line steps past all of them.
   */
  voiceNames: ReadonlySet<string>,
  /** Whether the part has more than one staff in any measure. */
  severalStaves: boolean,
  /** The score's later endings, as readAhead's laterEndings gives them. */
  endings: ReadonlyMap<number, number>,
): PartState {
  const ties = new TieResolver(endings)
  return {
    ...given,
    divisions: undefined,
    time: undefined,
    ownTime: undefined,
    opening: new Set(),
    earlyRests: new Set(),
    staves: { count: 1, most: 1, several: severalStaves, clefs: new Map(), lines: new Map() },
    spanners: new SpannerResolver(),
    slurs: new SlurResolver(),
    ties,
    melismaLines: new MelismaLines(),
    signatures: new PartSignatures(),
    lines: new PartLines(voiceNames, (note) => ties.tiesOn(note)),
    kit: { components: new Map(), keys: new Map() },
    carried: { tupletStops: [], tremolos: [] },
    openBeams: new OpenBeams(),
    transposition: new PartTransposition(),
    instruments: new InstrumentChanges(),
    tunings: new StringTunings(),
    graceColors: new GraceColors(),
    hiddenStaves: new HiddenStaves(),
  }
}
