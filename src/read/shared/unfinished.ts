// The model's shapes while the reader still fills them in. Each has the fields of
// its model type, and only those that a later step sets can change. The step that
// finishes one hands it on as the model type.

import type {
  Clef,
  Dynamic,
  Event,
  EventRest,
  Fine,
  GraceGroup,
  GraceType,
  KitNote,
  Lyric,
  Measure,
  MeasureText,
  Note,
  NoteValue,
  NoteValueQuantity,
  Ottava,
  Part,
  Score,
  Segno,
  SequenceItem,
  Space,
  StaffConfig,
  Tempo,
  Tuplet,
} from '../../model/score.js'
import type { Fraction } from '../../fraction.js'
import type { GraceIndex } from './places.js'

/** An event until its measure is whole. */
export interface ReadEvent extends Omit<Event, 'staff' | 'value' | 'lyrics' | 'body'> {
  /** Set where the event is on another staff than its voice, once that staff is known. */
  staff: number | undefined
  /** Halved where the two-note tremolo it is in turns out to have one end. */
  value: NoteValue
  /** Each note of a chord adds the lyrics it sings. */
  lyrics: ReadonlyMap<string, Lyric>
  readonly body: EventRest | ReadEventNotes
}

/** The notes of an event until its measure is whole. Each note that joins the chord is added. */
export type ReadEventNotes =
  | {
      readonly kind: 'notes'
      notes: readonly [Note, ...Note[]]
      kitNotes: readonly KitNote[]
    }
  | {
      readonly kind: 'notes'
      notes: readonly Note[]
      kitNotes: readonly [KitNote, ...KitNote[]]
    }

/** A skip in a tuplet until the tuplet is settled, which can change the length written. */
export interface ReadSpace extends Omit<Space, 'duration'> {
  duration: Space['duration']
}

/** A tuplet until its measure is whole. */
export interface ReadTuplet extends Omit<Tuplet, 'inner' | 'outer' | 'content'> {
  // A bracket opens with the ratio its first note implies or its marker states, and
  // is settled on what it turns out to hold.
  inner: NoteValueQuantity
  outer: NoteValueQuantity
  /** Added to as the notes are read, and replaced where brackets change places. */
  content: SequenceItem[]
}

/** A grace group until the note it ornaments is read. Each grace note that joins changes it. */
export interface ReadGraceGroup extends Omit<GraceGroup, 'content' | 'slashed' | 'graceType'> {
  content: readonly Event[]
  /** The last note to join can be the one with the slash. */
  slashed: boolean
  graceType: GraceType | undefined
}

/** A melisma line until the event it ends on is read. */
export interface ReadLyricExtender {
  target: string | undefined
}

/** A mark whose grace index is set as the grace notes at its position are read. */
export interface GracedMark {
  graceIndex?: GraceIndex
}
/** What the reader settles on a mark after it makes it. */
interface OpenVoice extends GracedMark {
  /** Dropped once the part is read, where the mark is for every voice. */
  voice?: string
}
interface OpenWording extends OpenVoice {
  /** Set once the words that close the mark are read. */
  suffix?: string
}

/** Each kind of `Mark` with its fields that are still open. */
type ReadMark<Mark, Open> = Mark extends unknown ? Omit<Mark, keyof Open> & Open : never

export type ReadClef = ReadMark<Clef, GracedMark>
export type ReadStaffConfig = ReadMark<StaffConfig, GracedMark>
/** What a sign says of the direction it is written in, which the model leaves out. */
interface SignDrawing extends GracedMark {
  /** Set where the direction draws words too, which can make the sign part of a jump. */
  readonly worded?: boolean
  /**
   * Where the right barline that draws the sign is written. The voice written last
   * can end before the measure does. A jump written there is beside the sign.
   */
  readonly barlineAt?: GracedMark & { readonly location: Fraction }
}
/** A segno or a coda, which have the same fields. */
export type ReadSign = ReadMark<Segno, SignDrawing>
export type ReadFine = ReadMark<Fine, GracedMark>
export type ReadTempo = ReadMark<Tempo, GracedMark>
export type ReadOttava = ReadMark<Ottava, OpenVoice>
export type ReadText = ReadMark<MeasureText, OpenVoice>
export type ReadDynamic = ReadMark<Dynamic, OpenWording>
export type ReadHairpin = Extract<ReadDynamic, { kind: 'gradual' }>

/**
 * A measure of a part until the marks in it are settled, which is after a part that
 * changes instrument is split.
 */
export interface ReadPartMeasure extends Omit<
  Measure,
  'sequences' | 'dynamics' | 'ottavas' | 'texts' | 'measureRepeat'
> {
  /** Changed once the whole part is read, because a melisma line spans measures. */
  sequences: Measure['sequences']
  /** The hairpins are added once the whole part is read, because a hairpin spans measures. */
  readonly dynamics: ReadDynamic[]
  /** Filled in once the whole part is read, because a shift spans measures. */
  readonly ottavas: ReadOttava[]
  readonly texts: ReadText[]
  /** Filled in once the whole part is read, because the sign runs measure to measure. */
  measureRepeat: number | undefined
}

/** A part until the marks in its measures are settled. */
export interface ReadPart extends Omit<Part, 'measures'> {
  readonly measures: readonly ReadPartMeasure[]
}

/** The score until the marks in its parts are settled. */
export interface ReadScore extends Omit<Score, 'parts'> {
  readonly parts: readonly ReadPart[]
}
